import fs from "node:fs";
import os from "node:os";
import { describe, expect, it } from "vitest";
import {
  type Adjective,
  bumpOf,
  codenames,
  type Noun,
  readAdjectives,
  readNouns,
  usedNames,
  remoteTags,
  lastRelease,
  nextTag,
  parseArgs,
  releaseBump,
} from "./release.js";

describe("bumpOf", () => {
  it.each([
    ["feat(chess): une animation", "minor"],
    ["feat: sans scope", "minor"],
    ["feat(scripts): render-preview --all", null],
    ["feat(release, ci): outillage seul", null],
    ["feat(scripts, starboard): un module aussi", "minor"],
    ["fix(starboard): un correctif", null],
    ["refactor(core)!: une rupture", "major"],
    ["feat(docker)!: rupture même en outillage", "major"],
    ["fix(core): x\n\nBREAKING CHANGE: une variable retirée", "major"],
    ["chore(deps): update x to v2\n\nBREAKING CHANGE: amont", null],
    ["chore(deps)!: update x to v2", null],
    ["feat(chess, deps): animation et chess.js à jour", "minor"],
    ["feat(core, deps)!: une rupture", "major"],
    ["Merge branch 'x'", null],
    ['Revert "feat(chess): une animation"', null],
    ["docs(release): explique BREAKING CHANGE dans le guide", null],
    ["Mise à jour sans type\n\nBREAKING CHANGE: une variable retirée", "major"],
  ] as const)("%j → %s", (message, bump) => {
    expect(bumpOf(message)).toBe(bump);
  });
});

describe("releaseBump", () => {
  it("is a patch without a feat outside the tooling", () => {
    expect(
      releaseBump(["fix(chess): a", "feat(scripts): b", "chore(deps): c"])
    ).toEqual({ bump: "patch", subjects: [] });
  });

  it("names the feats that make a minor", () => {
    expect(
      releaseBump(["feat(chess): a\n\ncorps", "fix(x): b", "feat(coc): c"])
    ).toEqual({ bump: "minor", subjects: ["feat(chess): a", "feat(coc): c"] });
  });

  it("names only the breaking changes when there are some", () => {
    expect(releaseBump(["feat(chess): a", "refactor(core)!: b"])).toEqual({
      bump: "major",
      subjects: ["refactor(core)!: b"],
    });
  });
});

describe("nextTag", () => {
  it.each([
    ["v0.33.0", "patch", "v0.33.1"],
    ["v0.33.1", "minor", "v0.34.0"],
    ["v0.33.1", "major", "v0.34.0"],
    ["v1.2.3", "major", "v2.0.0"],
    ["v1.2.3", "minor", "v1.3.0"],
  ] as const)("%s + %s → %s", (last, bump, next) => {
    expect(nextTag(last, bump)).toBe(next);
  });

  it("refuses what is not a version tag", () => {
    expect(() => nextTag("latest", "patch")).toThrow("not a version tag");
  });
});

describe("lastRelease", () => {
  it("is the highest release, prereleases and other tags left out", () => {
    expect(
      lastRelease(["v0.9.0", "v0.10.0", "v0.11.0-rc.1", "latest", "v0.6.1"])
    ).toBe("v0.10.0");
  });

  it("is null without one", () => {
    expect(lastRelease(["v0.1.0-rc.1"])).toBeNull();
  });
});

describe("parseArgs", () => {
  it("defaults to origin/master and the computed version", () => {
    expect(parseArgs([])).toEqual({ ref: "origin/master", as: null });
  });

  it("reads --ref and --as", () => {
    expect(parseArgs(["--ref", "HEAD", "--as", "v1.0.0-rc.1"])).toEqual({
      ref: "HEAD",
      as: "v1.0.0-rc.1",
    });
  });

  it.each([
    [["--as", "1.0.0"], "--as takes a version tag"],
    [["--as"], "incomplete"],
    [["--ref", "--as"], "incomplete"],
    [["--yes"], "unknown"],
  ])("refuses %j", (args, message) => {
    expect(() => parseArgs(args)).toThrow(message);
  });
});

describe("remoteTags", () => {
  it("reads the tag names of git ls-remote, peeled lines left out", () => {
    expect(
      remoteTags(
        "a1\trefs/tags/v0.33.0\nb2\trefs/tags/v0.33.0^{}\nc3\trefs/tags/v0.6.1-rc.1\n"
      )
    ).toEqual(["v0.33.0", "v0.6.1-rc.1"]);
  });
});

const ADJECTIVES = readAdjectives(
  new URL("release-names/adjectives.tsv", import.meta.url)
);
const NOUNS = readNouns(new URL("release-names/nouns.tsv", import.meta.url));
const EXCLUDED = new Set(
  fs
    .readFileSync(
      new URL("release-names/excluded.txt", import.meta.url),
      "utf8"
    )
    .split("\n")
    .filter((line) => line && !line.startsWith("#"))
);

describe("release-names", () => {
  it("holds thousands of single words, each once, none excluded", () => {
    const nouns = NOUNS.map((noun) => noun.word);
    const adjectives = ADJECTIVES.flatMap((a) => [a.masculine, a.feminine]);
    expect(nouns.length).toBeGreaterThan(1000);
    expect(ADJECTIVES.length).toBeGreaterThan(1000);
    expect(new Set(nouns).size).toBe(nouns.length);
    for (const word of [...nouns, ...adjectives]) {
      expect(word).toMatch(/^\p{Ll}+$/u);
      expect(EXCLUDED.has(word)).toBe(false);
    }
  });
});

const lynx: Noun = { word: "lynx", feminine: false };
const vif: Adjective = { masculine: "vif", feminine: "vive" };
const sage: Adjective = { masculine: "sage", feminine: "sage" };

describe("codenames", () => {
  const first = (tag: string, used = new Set<string>()) =>
    codenames(tag, ADJECTIVES, NOUNS, used).next().value;

  it("draws the same names for the same version", () => {
    expect(first("v0.33.1")).toBe(first("v0.33.1"));
    expect(first("v0.33.1")).toMatch(/^\p{Lu}\p{Ll}* \p{Ll}+$/u);
  });

  it("agrees the adjective with the noun's gender", () => {
    const vodka: Noun = { word: "vodka", feminine: true };
    expect(codenames("v1.0.0", [vif], [vodka], new Set()).next().value).toBe(
      "Vodka vive"
    );
    expect(codenames("v1.0.0", [vif], [lynx], new Set()).next().value).toBe(
      "Lynx vif"
    );
  });

  it("never gives a used name, nor one twice", () => {
    const taken = first("v0.33.1") as string;
    expect(first("v0.33.1", new Set([taken.toLowerCase()]))).not.toBe(taken);
    const names = [...codenames("v1.0.0", [vif, sage], [lynx], new Set())];
    expect(names.sort()).toEqual(["Lynx sage", "Lynx vif"]);
  });

  it("ends when every combination is used", () => {
    const names = codenames("v1.0.0", [vif], [lynx], new Set(["lynx vif"]));
    expect(names.next().done).toBe(true);
  });

  it("ends on empty lists", () => {
    expect(codenames("v1.0.0", [], [lynx], new Set()).next().done).toBe(true);
  });
});

describe("readAdjectives", () => {
  it("reads the feminine, the masculine standing in when missing", () => {
    const file = new URL(
      `file://${os.tmpdir()}/release-adjectives-${process.pid}.tsv`
    );
    fs.writeFileSync(file, "# licence\nvif\tvive\n\nsage\n");
    try {
      expect(readAdjectives(file)).toEqual([vif, sage]);
    } finally {
      fs.rmSync(file);
    }
  });
});

describe("usedNames", () => {
  it("reads the code names of tag subjects, those without one left out", () => {
    expect(
      usedNames([
        "v0.33.1 — Héron perplexe",
        "v0.33.0",
        "",
        "v0.34.0 — Lynx vif",
      ])
    ).toEqual(new Set(["héron perplexe", "lynx vif"]));
  });
});
