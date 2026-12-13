// Points out code a change copies from another part of the bot under other
// names — its variables renamed, its strings or numbers changed — which
// copy-check, comparing lines as they are written, lets through. A hint, not
// a refusal: jscpd finds the renamed copies across src/, and this keeps those
// copy-check would refuse were they exact.
//
//   node scripts/duplicates/renamed-copies.ts <ref>      # the working tree against <ref> (CI: HEAD^1)
//   node scripts/duplicates/renamed-copies.ts --staged   # the staged changes (pre-commit)
//   node scripts/duplicates/renamed-copies.ts --hook     # Claude Code PostToolUse hook (JSON on stdin)
//
// A copy is kept when its two sides lie in two subsystems (two modules, a
// module and src/lib…), when the lines the change adds make up at least half
// of one side, which tells a new copy from an old one an edit touches, when
// that side holds MIN_SIGNIFICANT lines copy-check would compare (imports,
// builder chains and type members, which every module repeats, left out),
// and when no `copy-check: allow — <reason>` comment covers it. Exact copies
// are copy-check's.
//
// The hook compares the working tree with HEAD and reports the copies in the
// file just edited, each once per session, as find-similar does.
//
// --staged takes the lines the index adds, but jscpd reads the files on disk:
// an unstaged edit may shift what it reports, which a hint can afford.
//
// Output: one line per copy, "<n> lines  <file>:<start>-<end>  <file>:<start>-<end>",
// the changed side first, as copy-check writes them. Always exits 0 but on a
// usage error (2): when jscpd is missing or fails, it says so on stderr and
// lists nothing.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
// `.ts`, not `.js`: node runs this file as is, without the src/ build.
import { allowedNear, significantLines } from "./copy-check.ts";
import { checkoutOf, forgetOldSessions, stateFileFor } from "./find-similar.ts";
import {
  byCodePoint,
  changedLines,
  isSourceFile,
  readIfPresent,
  subsystemOf,
} from "./source-files.ts";

/** One side of a clone, its lines 1-based and inclusive. */
export interface Side {
  file: string;
  start: number;
  end: number;
}

export interface Clone {
  kind: string;
  first: Side;
  second: Side;
}

/** A renamed copy a change makes: the side it adds, and the code it copies. */
export interface RenamedCopy {
  changed: Side;
  other: Side;
}

export const MIN_SIGNIFICANT = 5;

// An import spans lines when it lists many names: left out of the tokens
// jscpd compares, or every file importing the same helpers looks copied.
// Within one statement: from a side-effect import or an `imported` to the
// next `from "…";`, the code in between would be left out too.
const IMPORT = String.raw`\bimport\s[^;]*?\bfrom\s*"[^"]*";`;

/**
 * jscpd's launcher: the one installed with this script, which a worktree
 * without node_modules still reaches, else the checkout's own; null when
 * neither is there. `resolve` stands in for require.resolve in tests.
 */
export function launcherFor(
  root: string,
  resolve: (id: string) => string = createRequire(import.meta.url).resolve
): string | null {
  try {
    return resolve("jscpd/run-jscpd.js");
  } catch {
    const own = path.join(root, "node_modules", "jscpd", "run-jscpd.js");
    return fs.existsSync(own) ? own : null;
  }
}

/**
 * The renamed copies jscpd finds in `root`'s src/, tests and previews left
 * out, or null when jscpd is missing or fails.
 */
export function renamedClones(root: string): Clone[] | null {
  const launcher = launcherFor(root);
  if (launcher === null) return null;
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "renamed-copies-"));
  try {
    execFileSync(
      process.execPath,
      [
        launcher,
        "src",
        "--format",
        "typescript",
        "--ignore",
        "**/*.test.ts,**/*.preview.ts,**/*.d.ts,**/generated/**",
        "--ignore-identifiers",
        "--ignore-literals",
        "--kind",
        "renamed",
        "--ignore-pattern",
        IMPORT,
        "--reporters",
        "json",
        "--output",
        out,
        "--report-name",
        "jscpd",
      ],
      { cwd: root, stdio: "ignore", maxBuffer: 64 * 1024 * 1024 }
    );
    return clonesOf(fs.readFileSync(path.join(out, "jscpd.json"), "utf8"));
  } catch {
    return null;
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
}

/** The clones of a jscpd JSON report, its paths made relative to the root. */
export function clonesOf(report: string): Clone[] {
  const { duplicates } = JSON.parse(report) as {
    duplicates?: {
      kind?: string;
      firstFile: { name: string; start: number; end: number };
      secondFile: { name: string; start: number; end: number };
    }[];
  };
  const side = (f: { name: string; start: number; end: number }): Side => ({
    // jscpd names a file from the path it scanned, src/.
    file: path.posix.join("src", f.name),
    start: f.start,
    end: f.end,
  });
  return (duplicates ?? []).map((d) => ({
    kind: d.kind ?? "",
    first: side(d.firstFile),
    second: side(d.secondFile),
  }));
}

// A clone settled whichever side is tried: within one subsystem, or allowed.
const STOP = Symbol("stop");

/**
 * The copy the change makes on the `changed` side of a clone; null when that
 * side is not what the change adds, so the other side is tried; STOP when the
 * clone is not reported at all.
 */
function copyFrom(
  changed: Side,
  other: Side,
  added: Map<string, Set<number>>,
  source: (file: string) => string | null
): RenamedCopy | typeof STOP | null {
  if (subsystemOf(changed.file) === subsystemOf(other.file)) return STOP;
  const lines = added.get(changed.file);
  if (!lines || !mostlyAdded(changed, lines)) return null;
  const text = source(changed.file);
  const copied = source(other.file);
  if (text === null || copied === null) return null;
  const significant = significantLines(text).filter(
    (l) => l.no >= changed.start && l.no <= changed.end
  ).length;
  if (significant < MIN_SIGNIFICANT) return null;
  if (
    allowedNear(text, changed.start, changed.end) ||
    allowedNear(copied, other.start, other.end)
  ) {
    return STOP;
  }
  return { changed, other };
}

/** Whether the change adds at least half the lines of `side`. */
function mostlyAdded(side: Side, lines: Set<number>): boolean {
  let fresh = 0;
  for (let n = side.start; n <= side.end; n++) {
    if (lines.has(n)) fresh++;
  }
  return fresh * 2 >= side.end - side.start + 1;
}

/**
 * The renamed copies a change makes, among `clones`: see the header for what
 * is kept. `added` maps each changed file to the line numbers it adds,
 * `source` reads a file of the tree the change makes.
 */
export function renamedCopies(
  clones: Clone[],
  added: Map<string, Set<number>>,
  source: (file: string) => string | null,
  prefer?: string
): RenamedCopy[] {
  const found = new Map<string, RenamedCopy>();
  for (const clone of clones) {
    if (clone.kind !== "renamed") continue;
    // When both sides are new, the copy is filed under the side tried first:
    // the file `prefer` names, which the hook reports on, else jscpd's first.
    const sides =
      clone.second.file === prefer
        ? ([clone.second, clone.first] as const)
        : ([clone.first, clone.second] as const);
    const copy =
      copyFrom(sides[0], sides[1], added, source) ??
      copyFrom(sides[1], sides[0], added, source);
    if (!copy || copy === STOP) continue;
    const key = `${copy.changed.file}:${copy.changed.start}-${copy.changed.end}`;
    if (!found.has(key)) found.set(key, copy);
  }
  return [...found.values()].sort(
    (a, b) =>
      byCodePoint(a.changed.file, b.changed.file) ||
      a.changed.start - b.changed.start
  );
}

export function formatRenamedCopy({ changed, other }: RenamedCopy): string {
  const lines = changed.end - changed.start + 1;
  return `${lines} lines  ${changed.file}:${changed.start}-${changed.end}  ${other.file}:${other.start}-${other.end}`;
}

/** The renamed copies the working tree of `root` adds since HEAD, or null. */
function copiesSinceHead(root: string, prefer: string): RenamedCopy[] | null {
  const added = changedLines(root, ["HEAD"]);
  // A file just written is not tracked yet, which git diff leaves out: all
  // its lines are new.
  const untracked = execFileSync(
    "git",
    [
      "-c",
      "core.quotePath=false",
      "ls-files",
      "--others",
      "--exclude-standard",
      "--",
      "src",
    ],
    { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }
  );
  for (const file of untracked.split("\n").filter(isSourceFile)) {
    const text = readIfPresent(path.join(root, file));
    if (text === null) continue;
    added.set(file, new Set(text.split("\n").map((_, i) => i + 1)));
  }
  if (added.size === 0) return [];
  const clones = renamedClones(root);
  if (clones === null) return null;
  return renamedCopies(
    clones,
    added,
    (file) => readIfPresent(path.join(root, file)),
    prefer
  );
}

/** The hook, on the JSON Claude Code sends; exported so tests run it in-process. */
export function hook(
  stdin: string,
  projectDir = process.env["CLAUDE_PROJECT_DIR"] ?? "."
): void {
  const payload = JSON.parse(stdin) as {
    session_id?: unknown;
    tool_input?: { file_path?: unknown };
  } | null;
  const edited = payload?.tool_input?.file_path;
  if (typeof edited !== "string") return;
  // Most edits are docs, configs or tests: settle them before calling git.
  if (!isSourceFile(edited.slice(edited.lastIndexOf("src/")))) return;
  const checkout = checkoutOf(path.resolve(projectDir, edited));
  if (!checkout) return;
  const { root } = checkout;
  const file = path.relative(root, checkout.file).split(path.sep).join("/");
  const copies = copiesSinceHead(root, file)?.filter(
    (c) => c.changed.file === file
  );
  if (!copies || copies.length === 0) return;

  // Once per copy and session: a copy kept after the hint stays. The key
  // names both sides, not the line numbers, which move with every edit.
  const session =
    typeof payload?.session_id === "string" ? payload.session_id : "";
  const stateFile = stateFileFor(root, `renamed-copies\n${session}`);
  let remembered = "";
  try {
    remembered = fs.readFileSync(stateFile, "utf8");
  } catch {
    // First report of this session.
  }
  const reported = new Set(remembered.split("\n"));
  const keyOf = (c: RenamedCopy) => `${c.changed.file}#${c.other.file}`;
  const fresh = copies.filter((c) => !reported.has(keyOf(c)));
  if (fresh.length === 0) return;
  fs.mkdirSync(path.dirname(stateFile), { recursive: true });
  forgetOldSessions(path.dirname(stateFile));
  fs.appendFileSync(stateFile, fresh.map((c) => `${keyOf(c)}\n`).join(""));
  process.stdout.write(
    JSON.stringify({
      decision: "block",
      reason:
        "This edit copies code another part of the bot has, under other names:\n" +
        fresh.map((c) => `  - ${formatRenamedCopy(c)}`).join("\n") +
        "\nRead the other side before going on. If it does the same job, share it " +
        "(extend it, or move it to #lib) instead of keeping two copies; " +
        "if the copy is on purpose, say why in one sentence and carry on.",
    }) + "\n"
  );
}

/** The command, run from `cwd`; exported so tests run it in-process. */
export function main(argv: string[], cwd = process.cwd()): number {
  const [target, ...rest] = argv;
  if (target === "--hook" && rest.length === 0) {
    // A hook that fails must not get in the way of the edit: report and pass.
    try {
      hook(fs.readFileSync(0, "utf8"));
    } catch (err) {
      process.stderr.write(`renamed-copies: ${String(err)}\n`);
    }
    return 0;
  }
  if (
    !target ||
    rest.length > 0 ||
    (target.startsWith("-") && target !== "--staged")
  ) {
    process.stderr.write(
      "usage: node scripts/duplicates/renamed-copies.ts (--staged | <ref> | --hook)\n"
    );
    return 2;
  }
  const root = execFileSync("git", ["rev-parse", "--show-toplevel"], {
    cwd,
    encoding: "utf8",
  }).trim();
  let added: Map<string, Set<number>>;
  try {
    added = changedLines(root, target === "--staged" ? ["--cached"] : [target]);
  } catch {
    process.stderr.write(`renamed-copies: no diff against ${target}\n`);
    return 2;
  }
  if (added.size === 0) return 0;
  const clones = renamedClones(root);
  if (clones === null) {
    process.stderr.write(
      "renamed-copies: jscpd did not run (pnpm install?): nothing checked\n"
    );
    return 0;
  }
  const copies = renamedCopies(clones, added, (file) =>
    readIfPresent(path.join(root, file))
  );
  if (copies.length > 0) {
    process.stdout.write(copies.map(formatRenamedCopy).join("\n") + "\n");
  }
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
