import { describe, expect, it } from "vitest";
import {
  bumpOf,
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
