import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  commentBody,
  IMAGES_MARKER,
  main,
  MARKER,
  MAX_UPLOADED,
  type ReportedPair,
  stageUploads,
  uploadedPairs,
  uploadName,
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
    same: pixels === 0,
  };
}

const added = (name: string): ReportedPair => ({
  ...pair(name, null),
  before: null,
});

/** An animated WebP pair, its structure the same or not, its size changed by size. */
function animated(
  name: string,
  structure: boolean,
  size: number
): ReportedPair {
  const base = pair(name, null);
  return {
    ...base,
    before: base.before!.replace(/\.png$/, ".webp"),
    after: base.after.replace(/\.png$/, ".webp"),
    webp: { structure, size },
    same: structure && Math.abs(size) <= 0.1,
  };
}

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
      "Les 2 images des prévisualisations sont identiques."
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

describe("animated WebP", () => {
  it("lists a changed structure, then a weight past the tolerance, and counts one within it as identical", () => {
    const body = commentBody(
      [
        animated("drift", true, 0.04),
        animated("heavier", true, 0.137),
        animated("lighter", true, -0.2),
        animated("frames", false, 0),
      ],
      { run: RUN }
    );

    expect(body).toContain("3 images sur 4 diffèrent de la branche de base.");
    expect(rows(body)).toEqual([
      "| card › heavier | poids +14 % |",
      "| card › lighter | poids −20 % |",
      "| card › frames | animation différente |",
    ]);
    expect(body).toContain("à ±10 % de poids");
    expect(body).toContain("- card › drift");
  });

  it("lists an entry drawn in another format than before", () => {
    const body = commentBody(
      [{ ...pair("board", null), formats: { before: "png", after: "webp" } }],
      { run: RUN }
    );
    expect(rows(body)).toEqual(["| card › board | format PNG → WebP |"]);
  });

  it("names the weight of an identical one with --all", () => {
    const body = commentBody(
      [animated("drift", true, -0.04), animated("still", true, 0)],
      { all: true, run: RUN }
    );
    expect(rows(body)).toEqual([
      "| card › drift | identique (WebP, poids −4 %) |",
      "| card › still | identique (WebP, poids ±0 %) |",
    ]);
  });

  it("stages a WebP pair for Argos as WebP", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "render-diff-webp-"));
    const changed = {
      ...animated("frames", false, 0),
      before: `${dir}/frames-before.webp`,
      after: `${dir}/frames-after.webp`,
    };
    fs.writeFileSync(changed.before, "a");
    fs.writeFileSync(changed.after, "b");
    stageUploads([changed], `${dir}/upload`);

    expect(fs.readdirSync(`${dir}/upload`).sort()).toEqual([
      "modules.x.rendering.card--frames-after.webp",
      "modules.x.rendering.card--frames-before.webp",
      "names.json",
    ]);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("images", () => {
  it("leaves room for the images only when an image is listed", () => {
    expect(commentBody([pair("a", 2)], { run: RUN })).toContain(
      `\n${IMAGES_MARKER}\n`
    );
    expect(commentBody([pair("a", 0)], { run: RUN })).not.toContain(
      IMAGES_MARKER
    );
  });

  it("names a pair after its preview file and entry, apart from another file's entry of the same name", () => {
    expect(uploadName(pair("single", 1, "birthday-card"))).toBe(
      "modules.x.rendering.birthday-card--single"
    );
    expect(uploadName(pair("a|b ✨", 1))).toBe(
      "modules.x.rendering.card--a_b__"
    );
  });

  it("shows the changed pairs, largest first, then the new ones, at most MAX_UPLOADED", () => {
    const shown = uploadedPairs([
      pair("same", 0),
      added("fresh"),
      pair("small", 1),
      pair("big", 9),
    ]);
    expect(shown.map((p) => p.name)).toEqual(["big", "small", "fresh"]);
    const many = Array.from({ length: MAX_UPLOADED + 5 }, (_, i) =>
      pair(`p${i}`, i + 1)
    );
    expect(uploadedPairs(many)).toHaveLength(MAX_UPLOADED);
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

  it("copies the images to show for Argos, with their titles", () => {
    const dir = report([]);
    const changed = {
      ...pair("a", 5),
      before: `${dir}/a-before.png`,
      after: `${dir}/a-after.png`,
    };
    const fresh = { ...added("b"), after: `${dir}/b-after.png` };
    for (const file of [changed.before, changed.after, fresh.after]) {
      fs.writeFileSync(file, file);
    }
    stageUploads([pair("same", 0), changed, fresh], `${dir}/upload`);

    expect(fs.readdirSync(`${dir}/upload`).sort()).toEqual([
      "modules.x.rendering.card--a-after.png",
      "modules.x.rendering.card--a-before.png",
      "modules.x.rendering.card--b-after.png",
      "names.json",
    ]);
    expect(
      fs.readFileSync(
        `${dir}/upload/modules.x.rendering.card--a-before.png`,
        "utf8"
      )
    ).toBe(changed.before);
    expect(
      JSON.parse(fs.readFileSync(`${dir}/upload/names.json`, "utf8"))
    ).toEqual({
      "modules.x.rendering.card--a": "card › a",
      "modules.x.rendering.card--b": "card › b",
    });
  });

  it("stages the images with --upload", () => {
    const dir = report([]);
    const changed = {
      ...pair("a", 5),
      before: `${dir}/a-before.png`,
      after: `${dir}/a-after.png`,
    };
    fs.writeFileSync(changed.before, "x");
    fs.writeFileSync(changed.after, "y");
    fs.writeFileSync(
      `${dir}/report.json`,
      JSON.stringify({ pairs: [changed] })
    );
    expect(
      main([
        `${dir}/report.json`,
        `${dir}/body.md`,
        "--upload",
        `${dir}/up`,
        "--run",
        RUN,
      ])
    ).toBe(0);
    expect(fs.existsSync(`${dir}/up/names.json`)).toBe(true);
  });

  it.each([
    [["report.json"]],
    [["report.json", "body.md"]],
    [["report.json", "body.md", "--run"]],
    [["report.json", "body.md", "extra", "--run", RUN]],
    [["report.json", "body.md", "--run", RUN, "--upload"]],
    [["report.json", "body.md", "--run", "--upload", "dir"]],
  ])("shows its usage for %j", (args) => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(main(args)).toBe(2);
    expect(error.mock.calls.flat().join("")).toContain("usage:");
  });
});
