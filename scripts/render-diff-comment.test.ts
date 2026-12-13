import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  commentBody,
  main,
  MARKER,
  type ReportedPair,
} from "./render-diff-comment.ts";

const RUN = "https://github.com/o/r/actions/runs/1";

function pair(
  name: string,
  pixels: number | null,
  preview = "card"
): ReportedPair {
  const folder = `/out/src/modules/x/rendering/${preview}`;
  return {
    preview: `src/modules/x/rendering/${preview}.preview.ts`,
    name,
    before: `${folder}/${name}-before.png`,
    after: `${folder}/${name}-after.png`,
    pixels,
  };
}

const added = (name: string): ReportedPair => ({
  ...pair(name, null),
  before: null,
});

function rows(body: string): string[] {
  return body.split("\n").filter((line) => line.startsWith("| card"));
}

describe("commentBody", () => {
  it("lists the images that differ, the largest change first, and only counts the identical ones", () => {
    const body = commentBody(
      [
        pair("same", 0),
        pair("small", 3),
        pair("resized", null),
        pair("big", 1200),
      ],
      { run: RUN }
    );

    expect(body.startsWith(`${MARKER}\n`)).toBe(true);
    expect(body).toContain("3 images sur 4 diffèrent de la branche de base.");
    expect(rows(body)).toEqual([
      "| card › resized | taille différente |",
      "| card › big | 1\u202f200 pixels différents |",
      "| card › small | 3 pixels différents |",
    ]);
    expect(body).toContain(`du [run](${RUN})`);
    expect(body).toContain("<details><summary>1 identique</summary>");
    expect(body).toContain("- card › same");
    expect(body).not.toContain("![");
  });

  it("says when every image is identical, with no table nor link", () => {
    const body = commentBody([pair("a", 0), pair("b", 0)], { run: RUN });
    expect(body).toContain(
      "Les 2 images des prévisualisations sont identiques au pixel près."
    );
    expect(body).not.toContain("| Image | Écart |");
    expect(body).not.toContain(RUN);
  });

  it("lists the identical images too with --all, to check the comment itself", () => {
    const body = commentBody([pair("a", 0)], { all: true, run: RUN });
    expect(rows(body)).toEqual(["| card › a | identique |"]);
  });

  it("keeps a name with a pipe inside its cell", () => {
    const body = commentBody([pair("a|b", 1)], { run: RUN });
    expect(body).toContain("| card › a\\|b |");
  });

  it("lists an image the base cannot draw as new, after the changed ones", () => {
    const body = commentBody(
      [pair("same", 0), added("fresh"), pair("small", 3)],
      { run: RUN }
    );
    expect(body).toContain(
      "1 image sur 3 diffère de la branche de base, 1 y est nouvelle."
    );
    expect(rows(body)).toEqual([
      "| card › small | 3 pixels différents |",
      "| card › fresh | nouvelle |",
    ]);
  });

  it("says when the only changes are new images", () => {
    const body = commentBody([pair("same", 0), added("a"), added("b")], {
      run: RUN,
    });
    expect(body).toContain(
      "2 images sur 3 sont nouvelles, absentes de la branche de base."
    );
  });
});

describe("main", () => {
  const made: string[] = [];
  afterEach(() => {
    for (const dir of made.splice(0))
      fs.rmSync(dir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  function report(pairs: ReportedPair[]): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "render-diff-comment-"));
    made.push(dir);
    fs.writeFileSync(`${dir}/report.json`, JSON.stringify({ pairs }));
    return dir;
  }

  it("writes the body, the run's link included", () => {
    const dir = report([pair("a", 5)]);
    expect(
      main([`${dir}/report.json`, `${dir}/body.md`, "--run", RUN, "--all"])
    ).toBe(0);
    const body = fs.readFileSync(`${dir}/body.md`, "utf8");
    expect(body).toContain("| card › a | 5 pixels différents |");
    expect(body).toContain(`du [run](${RUN})`);
  });

  it.each([
    [["report.json"]],
    [["report.json", "body.md"]],
    [["report.json", "body.md", "--run"]],
    [["report.json", "body.md", "extra", "--run", RUN]],
  ])("shows its usage for %j", (args) => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(main(args)).toBe(2);
    expect(error.mock.calls.flat().join("")).toContain("usage:");
  });
});
