import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { captureOutput, dropGitEnv, envWithoutGit } from "../test-support.js";
import {
  clonesOf,
  formatRenamedCopy,
  hook,
  launcherFor,
  main,
  renamedCopies,
  type Clone,
} from "./renamed-copies.js";

// Six significant lines, whatever the names.
const body = (name: string, item: string) =>
  [
    `export function ${name}(${item}s: string[]) {`,
    `  const kept = ${item}s.filter((${item}) => ${item}.length > 2);`,
    `  const total = kept.reduce((sum, ${item}) => sum + ${item}.length, 0);`,
    `  if (total === 0) return "none";`,
    `  const average = total / kept.length;`,
    `  const label = average > 10 ? "long" : "short";`,
    `  return \`\${kept.length} \${label}\`;`,
    "}",
    "",
  ].join("\n");

const clone = (first: string, second: string, kind = "renamed"): Clone => ({
  kind,
  first: { file: first, start: 1, end: 8 },
  second: { file: second, start: 1, end: 8 },
});

const lines = (from: number, to: number) =>
  new Set(Array.from({ length: to - from + 1 }, (_, i) => from + i));

describe("renamedCopies", () => {
  const sources: Record<string, string> = {
    "src/modules/a/x.ts": body("describeNames", "name"),
    "src/modules/b/y.ts": body("describeTitles", "title"),
    "src/modules/a/z.ts": body("describeTags", "tag"),
  };
  const read = (file: string) => sources[file] ?? null;

  it("keeps a renamed copy the change adds in another subsystem, its side first", () => {
    const added = new Map([["src/modules/b/y.ts", lines(1, 8)]]);
    const copies = renamedCopies(
      [clone("src/modules/a/x.ts", "src/modules/b/y.ts")],
      added,
      read
    );
    expect(copies.map(formatRenamedCopy)).toEqual([
      "8 lines  src/modules/b/y.ts:1-8  src/modules/a/x.ts:1-8",
    ]);
  });

  it("leaves out a copy within one subsystem, and exact copies", () => {
    const added = new Map([
      ["src/modules/a/z.ts", lines(1, 8)],
      ["src/modules/b/y.ts", lines(1, 8)],
    ]);
    expect(
      renamedCopies(
        [
          clone("src/modules/a/x.ts", "src/modules/a/z.ts"),
          clone("src/modules/a/x.ts", "src/modules/b/y.ts", "exact"),
        ],
        added,
        read
      )
    ).toEqual([]);
  });

  it("leaves out an old copy an edit only touches", () => {
    // One line of eight added: the copy was there before.
    const added = new Map([["src/modules/b/y.ts", new Set([4])]]);
    expect(
      renamedCopies(
        [clone("src/modules/a/x.ts", "src/modules/b/y.ts")],
        added,
        read
      )
    ).toEqual([]);
  });

  it("leaves out a copy of too few significant lines", () => {
    const short = [
      "export function f(a: number) {",
      "  return a;",
      "}",
      "",
    ].join("\n");
    const added = new Map([["src/modules/b/y.ts", lines(1, 3)]]);
    expect(
      renamedCopies(
        [
          {
            kind: "renamed",
            first: { file: "src/modules/a/x.ts", start: 1, end: 3 },
            second: { file: "src/modules/b/y.ts", start: 1, end: 3 },
          },
        ],
        added,
        (file) => (file === "src/modules/b/y.ts" ? short : read(file))
      )
    ).toEqual([]);
  });

  it("honours a copy-check: allow comment on either side", () => {
    const allowed = `// copy-check: allow — kept apart on purpose\n${body("describeTitles", "title")}`;
    const added = new Map([["src/modules/b/y.ts", lines(2, 9)]]);
    expect(
      renamedCopies(
        [
          {
            kind: "renamed",
            first: { file: "src/modules/a/x.ts", start: 1, end: 8 },
            second: { file: "src/modules/b/y.ts", start: 2, end: 9 },
          },
        ],
        added,
        (file) => (file === "src/modules/b/y.ts" ? allowed : read(file))
      )
    ).toEqual([]);
  });
});

describe("clonesOf", () => {
  it("reads jscpd's report, its paths from src/", () => {
    const report = JSON.stringify({
      duplicates: [
        {
          kind: "renamed",
          firstFile: { name: "modules/a/x.ts", start: 3, end: 9 },
          secondFile: { name: "lib/y.ts", start: 1, end: 7 },
        },
      ],
    });
    expect(clonesOf(report)).toEqual([
      {
        kind: "renamed",
        first: { file: "src/modules/a/x.ts", start: 3, end: 9 },
        second: { file: "src/lib/y.ts", start: 1, end: 7 },
      },
    ]);
    expect(clonesOf("{}")).toEqual([]);
  });
});

describe("main", () => {
  const env = envWithoutGit();
  let dir: string;

  beforeEach(dropGitEnv);
  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function git(...args: string[]) {
    const r = spawnSync("git", args, { cwd: dir, env, encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
  }

  function write(file: string, content: string) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), content);
  }

  /** A repository with one module, and the bot's own jscpd. */
  function repo(withJscpd = true) {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "renamed-copies-"));
    git("init", "-q");
    git("config", "user.email", "test@example.com");
    git("config", "user.name", "test");
    write("src/modules/a/x.ts", body("describeNames", "name"));
    git("add", ".");
    git("commit", "-qm", "base");
    if (withJscpd) {
      fs.mkdirSync(path.join(dir, "node_modules"));
      fs.symlinkSync(
        path.resolve(import.meta.dirname, "../../node_modules/jscpd"),
        path.join(dir, "node_modules/jscpd")
      );
    }
  }

  const run = (...argv: string[]) => captureOutput(() => main(argv, dir));

  it("lists a renamed copy a commit adds to another module", () => {
    repo();
    write("src/modules/b/y.ts", body("describeTitles", "title"));
    git("add", "src");
    git("commit", "-qm", "copy");
    const r = run("HEAD^1");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(
      /^\d+ lines {2}src\/modules\/b\/y\.ts:\d+-\d+ {2}src\/modules\/a\/x\.ts:\d+-\d+\n$/
    );
  });

  it("lists the staged copy too, and nothing for a change that copies nothing", () => {
    repo();
    write("src/modules/b/y.ts", body("describeTitles", "title"));
    git("add", "src");
    expect(run("--staged").stdout).toContain("src/modules/b/y.ts");
    git("commit", "-qm", "copy");
    write("src/modules/c/z.ts", "export const z = 1;\n");
    git("add", "src");
    expect(run("--staged").stdout).toBe("");
  });

  it("finds jscpd next to the script, in a checkout without node_modules", () => {
    repo(false);
    write("src/modules/b/y.ts", body("describeTitles", "title"));
    git("add", "src");
    const r = run("--staged");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("src/modules/b/y.ts");
  });

  it("says so and passes when jscpd is nowhere", () => {
    repo(false);
    expect(
      launcherFor(dir, () => {
        throw new Error("not found");
      })
    ).toBeNull();
  });

  it("still sees the code between a side-effect import and a re-export", () => {
    repo();
    write(
      "src/modules/b/y.ts",
      `import "./side.js";\n${body("describeTitles", "title")}export { q } from "./q.js";\n`
    );
    git("add", "src");
    expect(run("--staged").stdout).toContain("src/modules/b/y.ts");
  });

  it("refuses a usage error and a base git does not know", () => {
    repo();
    expect(run().status).toBe(2);
    expect(run("--nope").status).toBe(2);
    expect(run("no-such-ref").status).toBe(2);
  });

  const runHook = (file: string, session = "s1") =>
    captureOutput(() => {
      hook(
        JSON.stringify({
          session_id: session,
          tool_input: { file_path: file },
        }),
        dir
      );
      return 0;
    });

  it("as a hook, blocks once per session on a copy in the edited file", () => {
    repo();
    write("src/modules/b/y.ts", body("describeTitles", "title"));
    const first = runHook("src/modules/b/y.ts");
    expect(JSON.parse(first.stdout)).toMatchObject({ decision: "block" });
    expect(first.stdout).toContain("src/modules/a/x.ts");
    expect(runHook("src/modules/b/y.ts").stdout).toBe("");
    expect(runHook("src/modules/b/y.ts", "s2").stdout).not.toBe("");
  });

  it("as a hook, reports a copy between two new files on either one", () => {
    repo();
    // Not the shape of the base's x.ts, which would pair with each of them.
    const other = (name: string, item: string) =>
      [
        `export async function ${name}(${item}Id: string) {`,
        `  const found = await store.get(${item}Id);`,
        `  if (!found) throw new Error("missing ${item}");`,
        `  const parts = found.name.split(":");`,
        `  const head = parts.shift() ?? "";`,
        `  await audit.write({ id: ${item}Id, head });`,
        `  return parts.join("/");`,
        "}",
        "",
      ].join("\n");
    write("src/modules/alpha/rank.ts", other("loadRank", "rank"));
    write("src/modules/zeta/rank.ts", other("loadLevel", "level"));
    // Whichever of the two jscpd lists first.
    expect(runHook("src/modules/zeta/rank.ts", "z").stdout).toContain(
      "src/modules/zeta/rank.ts:"
    );
    expect(runHook("src/modules/alpha/rank.ts", "a").stdout).toContain(
      "src/modules/alpha/rank.ts:"
    );
  });

  it("as a hook, says nothing on another file, a test or a committed copy", () => {
    repo();
    write("src/modules/b/y.ts", body("describeTitles", "title"));
    write("src/modules/c/z.ts", "export const z = 1;\n");
    expect(runHook("src/modules/c/z.ts").stdout).toBe("");
    expect(runHook("src/modules/b/y.test.ts").stdout).toBe("");
    git("add", "src");
    git("commit", "-qm", "copy");
    expect(runHook("src/modules/b/y.ts", "s3").stdout).toBe("");
  });
});
