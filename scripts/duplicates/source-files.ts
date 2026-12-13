// The bot's own source files, as the reuse checks (copy-check, find-similar)
// see them: tracked or new `.ts` files under src/, without tests, previews and
// type declarations, whose code is not shared on purpose.
import { execFileSync } from "node:child_process";
import fs from "node:fs";

export function isSourceFile(file: string): boolean {
  return (
    file.startsWith("src/") &&
    file.endsWith(".ts") &&
    !/\.(test|integration\.test|preview|d)\.ts$/.test(file)
  );
}

/** Repository-relative paths, tracked and untracked (ignored files excepted). */
export function sourceFiles(cwd: string): string[] {
  const out = execFileSync(
    "git",
    [
      // Accented paths as they are, not quoted and escaped.
      "-c",
      "core.quotePath=false",
      "ls-files",
      "--cached",
      "--others",
      "--exclude-standard",
      "--",
      "src",
    ],
    { cwd, encoding: "utf8" }
  );
  return [...new Set(out.split("\n"))].filter(isSourceFile).sort(byCodePoint);
}

/**
 * The part of the bot a file belongs to: each module is one
 * (`src/modules/birthday`), and so is each other folder of src/ (`src/lib`).
 */
export function subsystemOf(file: string): string {
  const parts = file.split("/");
  if (parts[1] === "modules" && parts.length > 3)
    return parts.slice(0, 3).join("/");
  return parts.length > 2 ? parts.slice(0, 2).join("/") : file;
}

/**
 * Orders strings by their UTF-8 bytes, as git does: the same on every
 * machine, whatever the locale (localeCompare follows LANG), and beyond the
 * BMP too (`<` compares UTF-16 units, which differ there).
 */
export function byCodePoint(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/**
 * A file's content, or null when it is gone: a file listed a moment ago may
 * be deleted before it is read (an edit running beside), and reading at once
 * leaves no gap between a check and the read.
 */
export function readIfPresent(full: string): string | null {
  try {
    return fs.readFileSync(full, "utf8");
  } catch (err) {
    // Gone, or a directory on its path replaced by a file.
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return null;
    throw err;
  }
}

/**
 * The lines a change adds to the source files of src/, by file: `against` is
 * `["--cached"]` for the staged changes, or a ref for the working tree
 * against it. A moved file adds no line, whatever the user's diff settings.
 */
export function changedLines(
  root: string,
  against: string[]
): Map<string, Set<number>> {
  const diff = execFileSync(
    "git",
    [
      "-c",
      "core.quotePath=false",
      "diff",
      "-U0",
      "--no-color",
      "--no-ext-diff",
      "--diff-filter=AMR",
      // Whatever diff.mnemonicPrefix, diff.noprefix or diff.renames say:
      // addedLines reads b/, and a moved file adds no line.
      "--src-prefix=a/",
      "--dst-prefix=b/",
      "--find-renames",
      ...against,
      "--",
      "src",
    ],
    { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }
  );
  return new Map([...addedLines(diff)].filter(([file]) => isSourceFile(file)));
}

/** Added line numbers per file, from a `git diff -U0` output. */
export function addedLines(diff: string): Map<string, Set<number>> {
  const added = new Map<string, Set<number>>();
  let current: Set<number> | undefined;
  for (const line of diff.split("\n")) {
    // A path with a space ends with a tab.
    const file = /^\+\+\+ b\/(.+?)\t?$/.exec(line);
    if (file) {
      current = new Set();
      added.set(file[1]!, current);
      continue;
    }
    if (line.startsWith("+++ ")) {
      current = undefined; // a deleted file
      continue;
    }
    const hunk = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunk && current) {
      const start = Number(hunk[1]);
      const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
      for (let n = start; n < start + count; n++) current.add(n);
    }
  }
  return added;
}
