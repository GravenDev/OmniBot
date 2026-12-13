import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";
import { createCanvas } from "@napi-rs/canvas";
import { afterEach, describe, expect, it } from "vitest";
import {
  comparePairs,
  differingPixels,
  exitCode,
  installDependencies,
  main,
  outFolder,
  outputName,
  pairLine,
  parseArgs,
  previewTargets,
  reportedPairs,
  rgba,
} from "./render-preview.js";

describe("parseArgs", () => {
  it("takes the preview file and defaults the rest", () => {
    expect(parseArgs(["a/report.preview.ts"])).toEqual({
      file: "a/report.preview.ts",
      before: null,
      out: path.join(os.tmpdir(), "render-preview"),
      only: null,
      all: false,
      install: false,
      report: null,
    });
  });

  it("reads the options wherever they stand", () => {
    expect(
      parseArgs([
        "--before",
        "origin/master",
        "a/report.preview.ts",
        "--out",
        "shots",
        "--only",
        "report",
      ])
    ).toEqual({
      file: "a/report.preview.ts",
      before: "origin/master",
      out: "shots",
      only: "report",
      all: false,
      install: false,
      report: null,
    });
  });

  it("takes every preview file of the repository with --all", () => {
    expect(
      parseArgs([
        "--all",
        "--before",
        "origin/master",
        "--install",
        "--report",
        "r.json",
      ])
    ).toMatchObject({
      file: "",
      all: true,
      before: "origin/master",
      install: true,
      report: "r.json",
    });
  });

  it.each([
    [[], /usage/],
    [["a/report.ts"], /not a \.preview\.ts file/],
    [["a.preview.ts", "b.preview.ts"], /one preview file at a time/],
    [["a.preview.ts", "--before"], /--before needs a value/],
    [["a.preview.ts", "--out", "--only", "x"], /--out needs a value/],
    [["a.preview.ts", "--after", "x"], /unknown option --after/],
    [["--all", "a.preview.ts"], /--all or a preview file, not both/],
    [["a.preview.ts", "--install"], /--install needs --before/],
    [["a.preview.ts", "--report"], /--report needs a value/],
  ])("refuses %j", (args, message) => {
    expect(() => parseArgs(args)).toThrow(message);
  });
});

describe("outputName", () => {
  it("names the image after the preview and the side", () => {
    expect(outputName("report", "before")).toBe("report-before.png");
    expect(outputName("without members/2", "after")).toBe(
      "without-members-2-after.png"
    );
  });
});

describe("differingPixels", () => {
  /** A 3×2 image in 8-bit RGBA or RGB, every row with the given filter. */
  function encoded(pixels: number[], filter: number, channels = 4): Buffer {
    const header = Buffer.alloc(13);
    header.writeUInt32BE(3, 0);
    header.writeUInt32BE(2, 4);
    header.writeUInt8(8, 8);
    header.writeUInt8(channels === 4 ? 6 : 2, 9);
    const stride = 3 * channels;
    const raw: number[] = [];
    for (let y = 0; y < 2; y++) {
      raw.push(filter);
      for (let x = 0; x < stride; x++) {
        const left = x >= channels ? pixels[y * stride + x - channels]! : 0;
        const up = y > 0 ? pixels[(y - 1) * stride + x]! : 0;
        raw.push((pixels[y * stride + x]! - [0, left, up][filter]!) & 0xff);
      }
    }
    const chunk = (type: string, data: Buffer) => {
      const length = Buffer.alloc(4);
      length.writeUInt32BE(data.length);
      const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
      const crc = Buffer.alloc(4);
      crc.writeUInt32BE(crc32(body));
      return Buffer.concat([length, body, crc]);
    };
    return Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk("IHDR", header),
      chunk("IDAT", deflateSync(Buffer.from(raw))),
      chunk("IEND", Buffer.alloc(0)),
    ]);
  }
  const PIXELS = [
    10, 20, 30, 255, 200, 100, 50, 128, 0, 0, 0, 0, 11, 22, 33, 255, 201, 99,
    48, 127, 255, 255, 255, 255,
  ];

  it.each([1, 2])(
    "finds no difference between the same pixels filtered as %i rather than 0",
    async (filter) => {
      const plain = encoded(PIXELS, 0);
      const other = encoded(PIXELS, filter);
      expect(plain.equals(other)).toBe(false);
      expect(await differingPixels(plain, other)).toBe(0);
    }
  );

  it("counts the pixels whose colour or alpha changed", async () => {
    const changed = [...PIXELS];
    changed[3] = 254;
    changed[20] = 0;
    expect(await differingPixels(encoded(PIXELS, 0), encoded(changed, 1))).toBe(
      2
    );
  });

  it("reads an RGB image as opaque, equal to the same pixels in RGBA", async () => {
    const rgb = Array.from({ length: 18 }, (_, i) => i + 1);
    const opaque = rgb.flatMap((value, i) =>
      i % 3 === 2 ? [value, 255] : [value]
    );
    expect(await differingPixels(encoded(rgb, 0, 3), encoded(opaque, 0))).toBe(
      0
    );
  });

  it("refuses a corrupted file rather than compare it", async () => {
    const broken = encoded(PIXELS, 0);
    broken[broken.length - 20] ^= 0xff;
    await expect(differingPixels(encoded(PIXELS, 0), broken)).rejects.toThrow();
  });
});

describe("rgba", () => {
  it.each([
    [{ depth: 16, channels: 4 }, /16-bit/],
    [{ depth: 8, channels: 1, palette: [[0, 0, 0]] }, /palette/],
    [{ depth: 8, channels: 2 }, /2 channel/],
  ])("refuses %j rather than compare it wrong", (form, message) => {
    expect(() =>
      rgba({ width: 1, height: 1, data: [0, 0, 0, 0], ...form })
    ).toThrow(message);
  });
});

describe("comparePairs", () => {
  async function square(colour: string, size = 4): Promise<Buffer> {
    const canvas = createCanvas(size, size);
    const context = canvas.getContext("2d");
    context.fillStyle = colour;
    context.fillRect(0, 0, size, 1);
    return canvas.encode("png");
  }

  it("compares each pair by its pixels and leaves an unpaired image out", async () => {
    const dir = tempDir("render-preview-pairs-");
    const files = {
      "same-before.png": await square("#ff0000"),
      "same-after.png": await square("#ff0000"),
      "changed-before.png": await square("#ff0000"),
      "changed-after.png": await square("#00ff00"),
      "resized-before.png": await square("#ff0000"),
      "resized-after.png": await square("#ff0000", 5),
      "alone-after.png": await square("#ff0000"),
    };
    for (const [name, png] of Object.entries(files)) {
      fs.writeFileSync(path.join(dir, name), png);
    }
    const written = Object.keys(files).map((name) => path.join(dir, name));

    expect(await comparePairs(written)).toEqual([
      {
        name: "same",
        before: path.join(dir, "same-before.png"),
        after: path.join(dir, "same-after.png"),
        pixels: 0,
      },
      {
        name: "changed",
        before: path.join(dir, "changed-before.png"),
        after: path.join(dir, "changed-after.png"),
        pixels: 4,
      },
      {
        name: "resized",
        before: path.join(dir, "resized-before.png"),
        after: path.join(dir, "resized-after.png"),
        pixels: null,
      },
    ]);
  });

  it("keeps an image only the new code drew, as new, when asked", async () => {
    const dir = tempDir("render-preview-new-");
    const after = path.join(dir, "added-after.png");
    fs.writeFileSync(after, await square("#ff0000"));

    expect(await comparePairs([after], { unpaired: true })).toEqual([
      { name: "added", before: null, after, pixels: null },
    ]);
  });
});

// Every folder a test makes in the temporary directory, removed after it.
const made: string[] = [];
function tempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  made.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of made.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("previewTargets", () => {
  const root = fs.realpathSync(fileURLToPath(new URL("..", import.meta.url)));

  it("lists every tracked preview file of the repository with --all, in a stable order", () => {
    const { root: found, files } = previewTargets(
      parseArgs(["--all"]),
      path.join(root, "scripts")
    );
    expect(found).toBe(root);
    expect(files).toContain(
      path.join(root, "src/modules/chess/rendering/board.preview.ts")
    );
    expect(files.every((file) => file.endsWith(".preview.ts"))).toBe(true);
    expect(files).toEqual(files.toSorted((a, b) => (a < b ? -1 : 1)));
  });

  it("takes the one file given, in its repository", () => {
    const file = "src/modules/chess/rendering/board.preview.ts";
    expect(previewTargets(parseArgs([file]), root)).toEqual({
      root,
      files: [path.join(root, file)],
    });
  });

  it("refuses a file that does not exist", () => {
    expect(() =>
      previewTargets(parseArgs(["missing.preview.ts"]), root)
    ).toThrow("missing.preview.ts not found");
  });
});

describe("outFolder", () => {
  it("puts each file's images in a folder named after its path with --all", () => {
    expect(
      outFolder({ all: true, out: "/out" }, "/repo", "/repo/src/a/b.preview.ts")
    ).toBe(path.join("/out", "src/a/b"));
  });

  it("uses the output folder itself for one file", () => {
    expect(
      outFolder(
        { all: false, out: "/out" },
        "/repo",
        "/repo/src/a/b.preview.ts"
      )
    ).toBe("/out");
  });
});

describe("pairLine", () => {
  const pair = {
    preview: "src/a/card.preview.ts",
    name: "one",
    before: "/out/one-before.png",
    after: "/out/one-after.png",
  };

  it.each([
    [{ pixels: 0 }, false, "identical: one"],
    [{ pixels: 12 }, false, "differs: one (12 pixels)"],
    [{ pixels: null }, false, "differs: one (size)"],
    [{ pixels: null, before: null }, true, "new: src/a/card.preview.ts one"],
    [{ pixels: 3 }, true, "differs: src/a/card.preview.ts one (3 pixels)"],
  ])("prints %j (all: %s) as %s", (change, all, line) => {
    expect(pairLine({ ...pair, ...change }, all)).toBe(line);
  });
});

describe("exitCode", () => {
  const ok = { ok: true };
  const failed = { ok: false };

  it("is 0 when every side drew", () => {
    expect(exitCode([ok], [ok], false)).toBe(0);
  });

  it("fails when the new code cannot draw, with --all too", () => {
    expect(exitCode([failed], [ok], true)).toBe(1);
  });

  it("fails on the old side for one file, not with --all, where it is new", () => {
    expect(exitCode([ok], [failed], false)).toBe(1);
    expect(exitCode([ok], [failed], true)).toBe(0);
  });
});

describe("installDependencies", () => {
  it("installs from the worktree's lockfile, scripts off", () => {
    const calls: unknown[][] = [];
    installDependencies("/tree", ((...args: unknown[]) => {
      calls.push(args);
      return { status: 0 };
    }) as never);
    expect(calls).toEqual([
      [
        "pnpm",
        [
          "install",
          "--frozen-lockfile",
          "--ignore-scripts",
          "--prefer-offline",
        ],
        { cwd: "/tree", stdio: ["ignore", "inherit", "inherit"] },
      ],
    ]);
  });

  it.each([
    [{ status: 1 }, "exit 1"],
    [
      { status: null, error: new Error("spawn pnpm ENOENT") },
      "spawn pnpm ENOENT",
    ],
  ])("says why the install failed (%j)", (result, reason) => {
    expect(() => installDependencies("/tree", (() => result) as never)).toThrow(
      `pnpm install failed in /tree: ${reason}`
    );
  });
});

describe("reportedPairs", () => {
  it("names each pair after its file, relative to the repository", async () => {
    const dir = tempDir("render-preview-reported-");
    const after = path.join(dir, "fresh-after.png");
    const canvas = createCanvas(2, 2);
    fs.writeFileSync(after, await canvas.encode("png"));

    expect(
      await reportedPairs(
        dir,
        [{ file: path.join(dir, "src/x.preview.ts"), written: [after] }],
        { unpaired: true }
      )
    ).toEqual([
      {
        preview: path.join("src", "x.preview.ts"),
        name: "fresh",
        before: null,
        after,
        pixels: null,
      },
    ]);
  });
});

describe("render-preview", () => {
  const script = fileURLToPath(new URL("./render-preview.ts", import.meta.url));
  const preview =
    "src/modules/four-hour-game/rendering/profile-card.preview.ts";

  function run(...args: string[]) {
    return spawnSync(process.execPath, [script, ...args], {
      encoding: "utf8",
    });
  }

  function worktrees(): string {
    return execFileSync("git", ["worktree", "list"], { encoding: "utf8" });
  }

  function hasCommit(ref: string): boolean {
    return spawnSync("git", ["cat-file", "-e", `${ref}^{commit}`]).status === 0;
  }

  function drawPair(before: string) {
    // Compared with the list before the run: a worktree left by another run
    // (a stopped one) is not this run's.
    const existing = worktrees();
    const out = tempDir("render-preview-test-");
    const result = run(
      preview,
      "--before",
      before,
      "--only",
      "profile",
      "--out",
      out
    );
    expect(result.stderr).toMatch(/^worktree: .*render-preview-\S+\n$/);
    expect(result.status).toBe(0);
    expect(fs.readdirSync(out).sort()).toEqual([
      "profile-after.png",
      "profile-before.png",
    ]);
    expect(result.stdout.trim().split("\n")).toEqual([
      path.join(out, "profile-after.png"),
      path.join(out, "profile-before.png"),
      // The renderer did not change between the two sides.
      "identical: profile",
    ]);
    expect(worktrees()).toBe(existing);
  }

  it("reports each pair as JSON, run in this process", async () => {
    const out = tempDir("render-preview-main-");
    const report = path.join(out, "report.json");
    const code = await main([
      preview,
      "--before",
      "HEAD",
      "--only",
      "profile",
      "--out",
      out,
      "--report",
      report,
    ]);
    expect(code).toBe(0);
    expect(JSON.parse(fs.readFileSync(report, "utf8"))).toEqual({
      pairs: [
        {
          preview,
          name: "profile",
          before: path.join(out, "profile-before.png"),
          after: path.join(out, "profile-after.png"),
          pixels: 0,
        },
      ],
    });
  }, 60_000);

  it("draws both sides and removes the temporary worktree", () => {
    drawPair("HEAD");
  }, 60_000);

  // 693ff95 predates #lib/images/preview: the copied helper is what lets it draw.
  // CI clones one commit deep, so this runs where the history is.
  it.skipIf(!hasCommit("693ff95"))(
    "draws on a commit that predates the preview helpers",
    () => {
      drawPair("693ff95");
    },
    60_000
  );

  // caee2b0d predates the theme folders of #lib: a preview importing a
  // helper by its new path must still find the old commit's own.
  it.skipIf(!hasCommit("caee2b0d"))(
    "draws a preview that imports #lib by its new paths on a commit from before them",
    () => {
      const out = tempDir("render-preview-test-");
      const result = run(
        "src/modules/birthday/rendering/birthday-card.preview.ts",
        "--before",
        "caee2b0d",
        "--only",
        "single",
        "--out",
        out
      );
      expect(result.stderr).not.toContain("Cannot find module");
      expect(result.status).toBe(0);
      expect(fs.readdirSync(out).sort()).toEqual([
        "single-after.png",
        "single-before.png",
      ]);
    },
    120_000
  );

  it("fails when nothing is drawn", () => {
    const out = tempDir("render-preview-test-");
    const result = run(preview, "--only", "nope", "--out", out);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("no preview named nope");
    expect(fs.readdirSync(out)).toEqual([]);
  }, 30_000);

  it("fails an entry the data draws as undefined on the other commit", () => {
    const out = tempDir("render-preview-test-");
    // Inside the repository, as the script requires, but out of src/: a
    // concurrent tsc must not pick it up.
    const dir = fs.mkdtempSync(
      path.join(
        path.dirname(script),
        "..",
        "node_modules",
        ".render-preview-test-"
      )
    );
    const file = path.join(dir, "undefined.preview.ts");
    fs.writeFileSync(
      file,
      'import { createCanvas } from "@napi-rs/canvas";\n' +
        "export default { broken: async () => {\n" +
        "  const canvas = createCanvas(10, 10);\n" +
        '  canvas.getContext("2d").fillText(`${({} as { x?: string }).x} km`, 0, 0);\n' +
        '  return canvas.encode("png");\n} };\n'
    );
    try {
      const result = run(file, "--out", out);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(
        'after: broken failed: draws "undefined km"'
      );
      expect(fs.readdirSync(out)).toEqual([]);
    } finally {
      fs.rmSync(dir, { recursive: true });
    }
  }, 30_000);

  it("refuses a preview file outside the repository", () => {
    const dir = tempDir("render-preview-test-");
    const file = path.join(dir, "x.preview.ts");
    fs.writeFileSync(file, "export default {};\n");
    const result = run(file);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("is outside the repository");
  });

  it.each([
    ["another name", () => fs.mkdtempSync(path.join(os.tmpdir(), "not-ours-"))],
    [
      "a folder named like ours, not a worktree",
      () => fs.mkdtempSync(path.join(os.tmpdir(), "render-preview-")),
    ],
    [
      "a folder named like ours, outside the temporary directory",
      () =>
        fs.mkdtempSync(
          path.join(
            path.dirname(script),
            "..",
            "node_modules",
            "render-preview-"
          )
        ),
    ],
  ])("refuses to clean %s, and leaves it", (_, make) => {
    const dir = make();
    fs.writeFileSync(path.join(dir, "work"), "");
    try {
      const result = run("--clean", dir);
      expect(result.status).toBe(2);
      expect(fs.existsSync(path.join(dir, "work"))).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true });
    }
  });

  it("refuses to clean a worktree on a branch, with its uncommitted work", () => {
    const tree = fs.mkdtempSync(path.join(os.tmpdir(), "render-preview-"));
    execFileSync("git", [
      "worktree",
      "add",
      "--quiet",
      "-b",
      `test-${path.basename(tree)}`,
      tree,
      "HEAD",
    ]);
    fs.writeFileSync(path.join(tree, "uncommitted.txt"), "");
    try {
      const result = run("--clean", tree);
      expect(result.status).toBe(2);
      expect(result.stderr).toContain("is not a detached worktree");
      expect(fs.existsSync(path.join(tree, "uncommitted.txt"))).toBe(true);
    } finally {
      execFileSync("git", ["worktree", "remove", "--force", tree]);
      execFileSync("git", ["branch", "-D", `test-${path.basename(tree)}`]);
    }
  }, 30_000);

  it("refuses a relative path", () => {
    const result = run("--clean", "render-preview-abcdef");
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("give the absolute path");
  });

  it("removes a leftover worktree without touching what it links to", () => {
    const existing = worktrees();
    const tree = fs.mkdtempSync(path.join(os.tmpdir(), "render-preview-"));
    execFileSync("git", [
      "worktree",
      "add",
      "--detach",
      "--quiet",
      tree,
      "HEAD",
    ]);
    const target = tempDir("render-preview-target-");
    fs.writeFileSync(path.join(target, "keep"), "");
    fs.symlinkSync(target, path.join(tree, "node_modules"), "junction");
    const result = run("--clean", tree);
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(fs.existsSync(tree)).toBe(false);
    expect(fs.existsSync(path.join(target, "keep"))).toBe(true);
    expect(worktrees()).toBe(existing);
  }, 30_000);

  it("refuses a missing file before drawing anything", () => {
    const result = run("src/nope.preview.ts");
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("src/nope.preview.ts not found");
  });
});
