import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

// The no-restricted-imports overrides of .oxlintrc.json that keep modules to
// the services the core exposes and src/lib/ off the core and the modules, run on probe
// files laid out like the repository, with the rule refusing any ../ import
// in src/. When several patterns match an import, oxlint reports it once,
// with the message of the last one: the ../ entry comes first, so that a more
// precise one wins, and the runtime.js entry comes last.

const root = path.resolve(fileURLToPath(import.meta.url), "..", "..");

const RUNTIME = "gets the client from what calls it";
const CORE = "reaches the core only through the services the core exposes";
const LIB = "src/lib/ is what the core and the modules share";
const REGISTRY = "declares itself through defineModule";
const PARENT = "Import across directories with a #… subpath import";

// [file, import, the message expected, or null when allowed]
const CASES: [string, string, string | null][] = [
  ["src/modules/probe/sub/a.ts", "#core/runtime.js", RUNTIME],
  ["src/modules/probe/sub/a.ts", "../../../core/runtime.js", RUNTIME],
  ["src/modules/probe/sub/a.ts", "#core/boot/module-loader.js", CORE],
  ["src/modules/probe/sub/a.ts", "#core/core-t.js", CORE],
  ["src/modules/probe/sub/a.ts", "#core/i18n/en.json", CORE],
  ["src/modules/probe/sub/a.ts", "../../../core/loaders/x.js", PARENT],
  [
    "src/modules/probe/sub/a.ts",
    "#core/config/services/config.service.js",
    null,
  ],
  ["src/modules/probe/sub/a.ts", "../../../core/services/x.js", PARENT],
  [
    "src/modules/probe/sub/a.ts",
    "#core/guild-modules/services/module.service.js",
    null,
  ],
  ["src/modules/probe/sub/a.ts", "#core/http/services/http.service.js", null],
  [
    "src/modules/probe/sub/a.ts",
    "#core/pings/services/mention.service.js",
    null,
  ],
  ["src/modules/probe/sub/a.ts", "#core/config/values/x.js", CORE],
  ["src/modules/probe/sub/a.ts", "#core/privacy/services/x.service.js", CORE],
  ["src/modules/probe/sub/a.ts", "#core/services/config.service.js", CORE],
  [
    "src/modules/probe/c.test.ts",
    "#core/pings/services/mention.service.js",
    null,
  ],
  ["src/modules/probe/c.test.ts", "#core/dispatch/x.js", CORE],
  ["src/modules/probe/sub/a.ts", "../b.js", PARENT],
  ["src/modules/probe/sub/a.ts", "#lib/discord/permissions.js", null],
  ["src/modules/probe/sub/a.ts", "#lib/module/registry.js", REGISTRY],
  ["src/modules/probe/sub/a.ts", "#lib/module/declared.js", REGISTRY],
  ["src/modules/probe/sub/a.ts", "#lib/module/module.js", null],
  ["src/modules/probe/c.test.ts", "#lib/module/registry.js", null],
  ["src/core/probe/d.ts", "#lib/module/registry.js", null],
  ["src/modules/probe/sub/a.ts", "@discordjs/core/http-only", null],
  ["src/modules/probe/sub/a.ts", "./core/engine.js", null],
  ["src/modules/probe/sub/a.ts", "#modules/probe/core/engine.js", null],
  ["src/modules/probe/b.ts", "../../core/loaders/x.js", PARENT],
  ["src/modules/probe/b.ts", "../../core/services/x.js", PARENT],
  ["src/modules/probe/c.test.ts", "#core/i18n/en.json", null],
  ["src/modules/probe/c.test.ts", "#core/boot/module-loader.js", CORE],
  ["src/modules/probe/c.test.ts", "#core/runtime.js", RUNTIME],
  ["src/modules/probe/sub/h.test.ts", "../b.js", PARENT],
  ["src/core/probe/d.ts", "#core/runtime.js", null],
  ["src/core/probe/d.ts", "../runtime.js", PARENT],
  ["src/core/probe/d.ts", "./x.js", null],
  ["src/lib/e.ts", "#core/config/services/config.service.js", LIB],
  ["src/lib/e.ts", "#core/runtime.js", LIB],
  ["src/lib/e.ts", "../core/runtime.js", LIB],
  ["src/lib/e.ts", "#modules/sticky/x.js", LIB],
  ["src/lib/e.ts", "../modules/sticky/x.js", LIB],
  ["src/lib/e.ts", "#core/i18n/en.json", LIB],
  ["src/lib/e.ts", "./text.js", null],
  ["src/lib/e.ts", "#lib/text/markdown.js", null],
  ["src/lib/sub/f.ts", "../../core/runtime.js", LIB],
  ["src/lib/sub/f.ts", "../text.js", PARENT],
  ["src/lib/g.test.ts", "#core/i18n/en.json", null],
  ["src/lib/g.test.ts", "#core/runtime.js", LIB],
  ["src/lib/g.test.ts", "#modules/sticky/x.js", LIB],
  ["src/lib/sub/j.ts", "./../text.js", PARENT],
  ["src/lib/sub/j.ts", "./x/../../text.js", PARENT],
  ["src/modules/probe/sub/k.ts", "./../b.js", PARENT],
  ["src/utils/probe.ts", "../x.js", PARENT],
  ["src/prisma/probe.ts", "../x.js", PARENT],
  ["src/probe.ts", "../x.js", PARENT],
  ["src/probe.ts", "./lib/text.js", null],
  ["src/lib/sub/i.test.ts", "../text.js", PARENT],
];

type Override = { files: string[]; rules: Record<string, unknown> };

function boundaryConfig(): { plugins: never[]; overrides: Override[] } {
  const config = JSON.parse(
    fs.readFileSync(path.join(root, ".oxlintrc.json"), "utf8")
  ) as { overrides: Override[] };
  return {
    plugins: [],
    overrides: config.overrides.filter(
      (override) => "no-restricted-imports" in override.rules
    ),
  };
}

/** The no-restricted-imports overrides of these globs, in their order. */
function overridesFor(...globs: string[]): (Override | undefined)[] {
  const { overrides } = boundaryConfig();
  return globs.map((glob) =>
    overrides.find((override) => override.files.join() === glob)
  );
}

/** The messages oxlint gives each probe import, keyed `file:line`. */
function lintProbes(): Map<string, string[]> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omnibot-boundary-"));
  try {
    fs.writeFileSync(
      path.join(dir, ".oxlintrc.json"),
      JSON.stringify(boundaryConfig())
    );
    const lines = new Map<string, string[]>();
    for (const [file, specifier] of CASES) {
      lines.set(file, [...(lines.get(file) ?? []), `import "${specifier}";`]);
    }
    for (const [file, imports] of lines) {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      fs.writeFileSync(path.join(dir, file), imports.join("\n"));
    }
    const { stdout } = spawnSync(
      path.join(root, "node_modules", ".bin", "oxlint"),
      ["--format", "json", "src"],
      { cwd: dir, encoding: "utf8" }
    );
    const { diagnostics } = JSON.parse(stdout) as {
      diagnostics: {
        filename: string;
        help: string;
        labels: { span: { line: number } }[];
      }[];
    };
    const reports = new Map<string, string[]>();
    for (const d of diagnostics) {
      const key = `${d.filename}:${d.labels[0]!.span.line}`;
      reports.set(key, [...(reports.get(key) ?? []), d.help]);
    }
    return reports;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

it("gives module tests the same rule, #core/i18n/ and the registry aside", () => {
  const [source, tests] = overridesFor(
    "src/modules/**",
    "src/modules/**/*.test.ts"
  );
  expect([source?.files, tests?.files]).toEqual([
    ["src/modules/**"],
    ["src/modules/**/*.test.ts"],
  ]);
  const allowI18n = JSON.stringify(
    tests!.rules["no-restricted-imports"]
  ).replace(',"!#core/i18n/**"', "");
  // Tests mount a fake registry: the registry group is the source's own.
  const [level, options] = source!.rules["no-restricted-imports"] as [
    string,
    { patterns: { group: string[] }[] },
  ];
  const withoutRegistry = {
    patterns: options.patterns.filter(
      (pattern) => !pattern.group.includes("#lib/module/registry.js")
    ),
  };
  expect(allowI18n).toBe(JSON.stringify([level, withoutRegistry]));
});

it("gives src/lib/ tests the same rule, #core/i18n/ aside", () => {
  const [source, tests] = overridesFor("src/lib/**", "src/lib/**/*.test.ts");
  expect([source?.files, tests?.files]).toEqual([
    ["src/lib/**"],
    ["src/lib/**/*.test.ts"],
  ]);
  const allowI18n = JSON.stringify(
    tests!.rules["no-restricted-imports"]
  ).replace(',"!#core/i18n/**"', "");
  expect(allowI18n).toBe(
    JSON.stringify(source!.rules["no-restricted-imports"])
  );
});

describe("import boundaries of modules and src/lib/", () => {
  let reports: Map<string, string[]>;
  beforeAll(() => {
    reports = lintProbes();
  });

  const lineOf = (index: number) =>
    CASES.slice(0, index + 1).filter(([file]) => file === CASES[index]![0])
      .length;

  it.each(CASES.map((probe, index) => [...probe, index] as const))(
    "%s importing %s",
    (file, _, expected, index) => {
      const messages = reports.get(`${file}:${lineOf(index)}`) ?? [];
      if (expected === null) {
        expect(messages).toEqual([]);
      } else {
        expect(messages).toHaveLength(1);
        expect(messages[0]).toContain(expected);
      }
    }
  );
});
