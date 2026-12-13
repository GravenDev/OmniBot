import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { addedLines, byCodePoint, readIfPresent } from "./source-files.js";

describe("byCodePoint", () => {
  it("orders by UTF-8 bytes like git, beyond the BMP too", () => {
    // U+FF01 sorts before an emoji in UTF-8, after it in UTF-16 units.
    expect(["\u{1F600}", "\uFF01"].sort(byCodePoint)).toEqual([
      "\uFF01",
      "\u{1F600}",
    ]);
  });

  it("orders like git, whatever the locale", () => {
    expect(["a_b", "Z", "a-b", "a"].sort(byCodePoint)).toEqual([
      "Z",
      "a",
      "a-b",
      "a_b",
    ]);
  });
});

describe("readIfPresent", () => {
  it("reads a file, and gives null for one gone meanwhile", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "source-files-"));
    try {
      fs.writeFileSync(path.join(dir, "a.ts"), "x");
      expect(readIfPresent(path.join(dir, "a.ts"))).toBe("x");
      expect(readIfPresent(path.join(dir, "gone.ts"))).toBeNull();
      // A directory replaced by a file meanwhile.
      expect(readIfPresent(path.join(dir, "a.ts", "b.ts"))).toBeNull();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("addedLines", () => {
  it("reads a path with a space, which git ends with a tab", () => {
    const diff = ["+++ b/src/a b.ts\t", "@@ -0,0 +1 @@", "+x"].join("\n");
    expect(addedLines(diff)).toEqual(new Map([["src/a b.ts", new Set([1])]]));
  });

  it("collects the added line numbers of each file, skipping deletions", () => {
    const diff = [
      "diff --git a/src/a.ts b/src/a.ts",
      "--- a/src/a.ts",
      "+++ b/src/a.ts",
      "@@ -3,0 +4,2 @@ export function f() {",
      "+one",
      "+two",
      "@@ -10 +12 @@",
      "-old",
      "+new",
      "@@ -20,3 +21,0 @@",
      "diff --git a/src/b.ts b/src/b.ts",
      "--- a/src/b.ts",
      "+++ /dev/null",
      "@@ -1,2 +0,0 @@",
    ].join("\n");
    expect(addedLines(diff)).toEqual(
      new Map([["src/a.ts", new Set([4, 5, 12])]])
    );
  });
});
