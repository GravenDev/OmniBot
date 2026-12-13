import sharp from "sharp";
import { describe, expect, it } from "vitest";
import {
  sameAnimation,
  webpStructure,
  type WebpStructure,
} from "./webp-structure.ts";

/** A plain square of one colour, as a PNG. */
function square(colour: string, size = 16): Promise<Buffer> {
  return sharp({
    create: { width: size, height: size, channels: 4, background: colour },
  })
    .png()
    .toBuffer();
}

async function animation(
  colours: string[],
  options: { delay?: number[]; loop?: number; lossless?: boolean } = {}
): Promise<Buffer> {
  const frames = await Promise.all(colours.map((colour) => square(colour)));
  return sharp(frames, { join: { animated: true } })
    .webp({
      loop: options.loop ?? 0,
      delay: options.delay ?? colours.map(() => 100),
      lossless: options.lossless ?? false,
    })
    .toBuffer();
}

describe("webpStructure", () => {
  it("reads an animation's canvas, loop, and each frame's duration", async () => {
    const structure = webpStructure(
      await animation(["#ff0000", "#00ff00", "#0000ff"], {
        delay: [100, 200, 300],
        loop: 2,
      })
    );

    expect(structure).toMatchObject({ width: 16, height: 16, loop: 2 });
    expect(structure.frames.map((frame) => frame.duration)).toEqual([
      100, 200, 300,
    ]);
    for (const frame of structure.frames) {
      expect(frame.width).toBeLessThanOrEqual(16);
      expect(frame.x + frame.width).toBeLessThanOrEqual(16);
    }
  });

  it("tells lossless frames from lossy ones", async () => {
    const lossy = webpStructure(await animation(["#ff0000", "#00ff00"]));
    const lossless = webpStructure(
      await animation(["#ff0000", "#00ff00"], { lossless: true })
    );

    expect(lossy.frames[0]!.codec).toMatch(/^VP8(\+ALPH)?$/);
    expect(lossless.frames[0]!.codec).toBe("VP8L");
  });

  it("is the same for the same animation encoded at another quality", async () => {
    const frames = await Promise.all(
      ["#ff0000", "#00ff00"].map((colour) => square(colour))
    );
    const encode = (quality: number) =>
      sharp(frames, { join: { animated: true } })
        .webp({ quality, loop: 0, delay: [100, 100] })
        .toBuffer();
    const [low, high] = await Promise.all([encode(40), encode(95)]);

    expect(low.equals(high)).toBe(false);
    expect(webpStructure(low)).toEqual(webpStructure(high));
  });

  it("differs when a frame is added or its duration changes", async () => {
    const base = webpStructure(await animation(["#ff0000", "#00ff00"]));

    expect(
      webpStructure(await animation(["#ff0000", "#00ff00", "#0000ff"]))
    ).not.toEqual(base);
    expect(
      webpStructure(
        await animation(["#ff0000", "#00ff00"], { delay: [100, 900] })
      )
    ).not.toEqual(base);
  });

  it.each([
    ["lossy", { quality: 80 }, /^VP8(\+ALPH)?$/],
    ["lossless", { lossless: true }, /^VP8L$/],
  ])("reads a still %s image as one frame", async (_, options, codec) => {
    const image = await sharp(await square("#ff0000", 20))
      .webp(options)
      .toBuffer();
    const structure = webpStructure(image);

    expect(structure).toMatchObject({ width: 20, height: 20, loop: null });
    expect(structure.frames).toHaveLength(1);
    expect(structure.frames[0]).toMatchObject({ width: 20, height: 20 });
    expect(structure.frames[0]!.codec).toMatch(codec);
  });

  it("refuses what is not a WebP, or a truncated one", async () => {
    const image = await animation(["#ff0000", "#00ff00"]);
    const png = await square("#ff0000");

    expect(() => webpStructure(png)).toThrow("not a WebP file");
    expect(() => webpStructure(image.subarray(0, image.length - 10))).toThrow(
      "truncated"
    );
  });

  /** A RIFF WebP of the given chunks, written by hand. */
  function riff(...parts: [string, Buffer][]): Buffer {
    const body = Buffer.concat(
      parts.map(([id, payload]) => {
        const header = Buffer.alloc(8);
        header.write(id, 0, "latin1");
        header.writeUInt32LE(payload.length, 4);
        const padding = Buffer.alloc(payload.length % 2);
        return Buffer.concat([header, payload, padding]);
      })
    );
    const head = Buffer.alloc(12);
    head.write("RIFF", 0, "latin1");
    head.writeUInt32LE(body.length + 4, 4);
    head.write("WEBP", 8, "latin1");
    return Buffer.concat([head, body]);
  }

  const vp8x = Buffer.alloc(10);
  const vp8 = Buffer.from([0, 0, 0, 0x9d, 0x01, 0x2a, 16, 0, 16, 0]);

  it.each([
    ["no image data", riff(["EXIF", Buffer.alloc(2)]), "without VP8"],
    ["a bad VP8L signature", riff(["VP8L", Buffer.alloc(5)]), "invalid VP8L"],
    ["a bad VP8 start code", riff(["VP8 ", Buffer.alloc(10)]), "invalid VP8 "],
    ["a short VP8X", riff(["VP8X", Buffer.alloc(4)]), "invalid VP8X"],
    [
      "a short ANMF",
      riff(
        ["VP8X", vp8x],
        ["ANIM", Buffer.alloc(6)],
        ["ANMF", Buffer.alloc(8)]
      ),
      "invalid ANMF",
    ],
    [
      "a short ANIM",
      riff(["VP8X", vp8x], ["ANIM", Buffer.alloc(2)]),
      "invalid ANIM",
    ],
    [
      "an animation without frames",
      riff(["VP8X", vp8x], ["ANIM", Buffer.alloc(6)]),
      "without frames",
    ],
    [
      "a chunk longer than the file",
      (() => {
        const file = riff(["VP8 ", vp8]);
        file.writeUInt32LE(100, 16);
        return file;
      })(),
      "truncated WebP chunk VP8 ",
    ],
    [
      "a chunk header cut short",
      Buffer.concat([riff(["VP8 ", vp8]).subarray(0, 12), Buffer.alloc(4)]),
      "truncated",
    ],
  ])("refuses a file with %s", (_, file, message) => {
    // The RIFF size of a hand-cut file is set to what it holds.
    file.writeUInt32LE(file.length - 8, 4);
    expect(() => webpStructure(file)).toThrow(message);
  });

  it("reads a still image with an extended header as one frame", () => {
    const header = Buffer.alloc(10);
    header.writeUIntLE(15, 4, 3);
    header.writeUIntLE(15, 7, 3);
    expect(webpStructure(riff(["VP8X", header], ["VP8 ", vp8]))).toMatchObject({
      width: 16,
      height: 16,
      loop: null,
      frames: [{ codec: "VP8" }],
    });
  });
});

describe("sameAnimation", () => {
  const frame = {
    x: 0,
    y: 0,
    width: 16,
    height: 16,
    duration: 100,
    blend: true,
    dispose: false,
    codec: "VP8",
  };
  const base: WebpStructure = {
    width: 16,
    height: 16,
    loop: 0,
    frames: [frame, { ...frame, duration: 300 }],
  };

  it("ignores where the encoder puts each frame's rectangle, and its alpha", () => {
    expect(
      sameAnimation(base, {
        ...base,
        frames: [
          frame,
          {
            ...frame,
            duration: 300,
            x: 4,
            width: 8,
            codec: "VP8+ALPH",
            blend: false,
          },
        ],
      })
    ).toBe(true);
  });

  it.each([
    ["the canvas", { ...base, width: 32 }],
    ["the loop", { ...base, loop: 1 }],
    ["a duration", { ...base, frames: [frame, { ...frame, duration: 200 }] }],
    ["a frame count", { ...base, frames: [frame] }],
    [
      "a lossless frame",
      { ...base, frames: [frame, { ...frame, duration: 300, codec: "VP8L" }] },
    ],
  ])("tells a change of %s", (_, other) => {
    expect(sameAnimation(base, other)).toBe(false);
  });
});
