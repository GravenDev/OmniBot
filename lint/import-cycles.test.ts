import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Import cycles in src/, which oxlint's import/no-cycle cannot see: its
// resolver does not follow the `#…` subpath imports most cross-directory
// imports use. A cycle works only as long as no file of it reads another's
// export while loading, and the next import added to it can break startup.
//
// The graph holds the imports that run while a file loads: `import type` and
// `export type` load nothing, an `import()` runs only when called (the usual
// way out of a cycle), and tests are left out (vi.mock loads nothing).

const root = path.resolve(fileURLToPath(import.meta.url), "..", "..");
const src = path.join(root, "src");

// Edges kept on purpose, each one closing a cycle that exists already. The
// test fails when one disappears, so the list only shrinks. The core files
// below import the core module (its id, its registry) while the core module
// declares them: what they need from it belongs in a file of its own.
const CORE_MODULE = "src/core/core.module.ts";
const ACCEPTED: [string, string][] = [
  "src/core/commands/config.command.ts",
  "src/core/commands/module.command.ts",
  "src/core/config/channel-records-editor.ts",
  "src/core/config/config-edit.ts",
  "src/core/listeners/interaction-create/commands.ts",
  "src/core/listeners/interaction-create/components.ts",
  "src/core/listeners/interaction-create/gates.ts",
  "src/core/listeners/interaction-create/routing.ts",
  "src/core/loaders/command-loader.ts",
  "src/core/services/config.service.ts",
  "src/core/utils/core-config.ts",
].map((file) => [file, CORE_MODULE]);

const IMPORTS = [
  // import x from "…"; export { x } from "…": up to `from`, crossing no
  // string, so that `export const X = "./x.js"` is no import.
  /^[ \t]*(?:import|export)(?![ \t]+type[ \t{])\b[^;"'`]*?\bfrom[ \t]*["']([^"']+)["']/gm,
  // import "…";
  /^[ \t]*import[ \t]*["']([^"']+)["']/gm,
];

const isSource = (file: string) =>
  file.endsWith(".ts") &&
  !file.endsWith(".d.ts") &&
  !file.endsWith(".test.ts") &&
  !file.includes(`${path.sep}generated${path.sep}`);

/** The file an import names, for `#…` and relative imports into src/. */
function resolveImport(specifier: string, from: string): string | null {
  let target: string;
  if (specifier.startsWith("#")) {
    target = path.join(src, specifier.slice(1));
  } else if (specifier.startsWith(".")) {
    target = path.resolve(path.dirname(from), specifier);
  } else {
    return null;
  }
  const candidates = [target.replace(/\.js$/, ".ts"), `${target}.ts`];
  return candidates.find((c) => fs.existsSync(c) && isSource(c)) ?? null;
}

/**
 * The imports that run, as files of src/. Comments are dropped when they
 * start a line only: a `/*` inside a string ("src/*.prisma") opens none.
 */
function importsOf(text: string, from: string): string[] {
  const code = text
    .replaceAll(/^[ \t]*\/\*[\s\S]*?\*\//gm, "")
    .replaceAll(/^[ \t]*\/\/.*$/gm, "");
  const targets = new Set<string>();
  for (const pattern of IMPORTS) {
    for (const match of code.matchAll(pattern)) {
      const target = resolveImport(match[1]!, from);
      if (target) {
        targets.add(target);
      }
    }
  }
  return [...targets];
}

/** Strongly connected components of more than one file (Tarjan). */
function cycles(graph: Map<string, string[]>): string[][] {
  let next = 0;
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const found: string[][] = [];
  const visit = (v: string) => {
    index.set(v, next);
    low.set(v, next++);
    stack.push(v);
    onStack.add(v);
    for (const w of graph.get(v) ?? []) {
      if (!index.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v)!, low.get(w)!));
      } else if (onStack.has(w)) {
        low.set(v, Math.min(low.get(v)!, index.get(w)!));
      }
    }
    if (low.get(v) === index.get(v)) {
      const component: string[] = [];
      let w: string;
      do {
        w = stack.pop()!;
        onStack.delete(w);
        component.push(w);
      } while (w !== v);
      if (component.length > 1 || graph.get(v)?.includes(v)) {
        found.push(component.sort());
      }
    }
  };
  for (const v of graph.keys()) {
    if (!index.has(v)) {
      visit(v);
    }
  }
  return found;
}

/** A path with `/` whatever the platform, as ACCEPTED writes them. */
const posix = (file: string) => file.split(path.sep).join("/");

function sourceGraph(): Map<string, string[]> {
  const files = (fs.readdirSync(src, { recursive: true }) as string[])
    .map((file) => path.join(src, file))
    .filter(isSource);
  return new Map(
    files.map((file) => [
      posix(path.relative(root, file)),
      importsOf(fs.readFileSync(file, "utf8"), file).map((t) =>
        posix(path.relative(root, t))
      ),
    ])
  );
}

describe("import cycles in src/", () => {
  const graph = sourceGraph();
  const found = cycles(graph);

  it("reads the imports of every file", () => {
    expect(graph.size).toBeGreaterThan(100);
    expect(graph.get("src/core/services/config.service.ts")).toContain(
      "src/core/core.module.ts"
    );
  });

  it.each(ACCEPTED)("still needs the accepted edge %s → %s", (from, to) => {
    expect(graph.get(from)).toContain(to);
    expect(found.some((c) => c.includes(from) && c.includes(to))).toBe(true);
  });

  it("has no cycle besides the accepted edges", () => {
    const pruned = new Map(
      [...graph].map(([from, targets]) => [
        from,
        targets.filter(
          (to) => !ACCEPTED.some(([f, t]) => f === from && t === to)
        ),
      ])
    );
    expect(cycles(pruned)).toEqual([]);
  });
});

describe("cycle detection", () => {
  it("finds a cycle through # and relative imports", () => {
    const graph = new Map([
      ["a", ["b"]],
      ["b", ["c"]],
      ["c", ["a"]],
      ["d", ["a"]],
    ]);
    expect(cycles(graph)).toEqual([["a", "b", "c"]]);
  });

  it("reads load-time imports, skipping types, comments and import()", () => {
    const from = path.join(src, "lib", "time", "probe.ts");
    const text = [
      'const GLOB = "src/*.prisma";',
      'import { eachLimited } from "#lib/runtime/concurrency.js";',
      "/** A doc comment after a string holding a comment opener. */",
      'export const TEMPLATE = "./calendar.js";',
      'type T = typeof import("#lib/text/i18n.js");',
      'import { truncate } from "#lib/text/markdown.js";',
      'import type { Declared } from "#lib/module/declared.js";',
      'export type { Version } from "#lib/module/version.js";',
      'export { formatDuration } from "./duration.js";',
      "import {",
      "  NO_MENTIONS,",
      '} from "#lib/discord/mentions.js";',
      '// import "#lib/runtime/env.js";',
      '/* import "#lib/text/format.js"; */',
      'const m = await import("#lib/time/deadline.js");',
      'import { z } from "zod";',
    ].join("\n");
    expect(
      importsOf(text, from)
        .map((t) => path.relative(src, t))
        .sort()
    ).toEqual([
      "lib/discord/mentions.ts",
      "lib/runtime/concurrency.ts",
      "lib/text/markdown.ts",
      "lib/time/duration.ts",
    ]);
  });
});
