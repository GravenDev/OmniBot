// What an animated WebP is made of, read from its RIFF container without
// decoding a pixel: the canvas, the loop count, and each frame's place, size,
// duration, blending and codec. Two encodings of the same animation by two
// versions of libwebp share what sameAnimation compares; their pixels, lossy,
// do not. render-preview
// compares WebP images on it, plus their file size, as decoding them would
// take sharp, whose updates the comparison judges.

/** One frame: where it sits, how long it shows, how it is drawn. */
export interface WebpFrame {
  x: number;
  y: number;
  width: number;
  height: number;
  duration: number;
  blend: boolean;
  dispose: boolean;
  /** VP8 (lossy) or VP8L (lossless), with ALPH when a lossy frame has alpha. */
  codec: string;
}

export interface WebpStructure {
  width: number;
  height: number;
  /** 0 for forever; null for a still image. */
  loop: number | null;
  frames: WebpFrame[];
}

function uint24(data: Buffer, at: number): number {
  return data.readUIntLE(at, 3);
}

/** Each chunk of a RIFF body: its four-character code and its payload. */
function chunks(data: Buffer): { id: string; body: Buffer }[] {
  const found: { id: string; body: Buffer }[] = [];
  let at = 0;
  while (at < data.length) {
    if (at + 8 > data.length) {
      throw new Error("truncated WebP chunk header");
    }
    const id = data.toString("latin1", at, at + 4);
    const size = data.readUInt32LE(at + 4);
    const end = at + 8 + size;
    if (end > data.length) {
      throw new Error(`truncated WebP chunk ${id}`);
    }
    found.push({ id, body: data.subarray(at + 8, end) });
    // Chunks are padded to an even size.
    at = end + (size % 2);
  }
  return found;
}

/** The codec of a frame's bitstream chunks, and its size for a still image. */
function bitstream(parts: { id: string; body: Buffer }[]): {
  codec: string;
  width: number;
  height: number;
} {
  const alpha = parts.some((part) => part.id === "ALPH");
  const image = parts.find((part) => part.id === "VP8 " || part.id === "VP8L");
  if (!image) {
    throw new Error("WebP frame without VP8 or VP8L data");
  }
  if (image.id === "VP8L") {
    if (image.body.length < 5 || image.body[0] !== 0x2f) {
      throw new Error("invalid VP8L header");
    }
    const bits = image.body.readUInt32LE(1);
    return {
      codec: "VP8L",
      width: (bits & 0x3fff) + 1,
      height: ((bits >>> 14) & 0x3fff) + 1,
    };
  }
  if (
    image.body.length < 10 ||
    image.body[3] !== 0x9d ||
    image.body[4] !== 0x01 ||
    image.body[5] !== 0x2a
  ) {
    throw new Error("invalid VP8 header");
  }
  return {
    codec: alpha ? "VP8+ALPH" : "VP8",
    width: image.body.readUInt16LE(6) & 0x3fff,
    height: image.body.readUInt16LE(8) & 0x3fff,
  };
}

/** A still image: one frame covering the canvas, shown for good. */
function stillImage(
  width: number,
  height: number,
  codec: string
): WebpStructure {
  const frame = { x: 0, y: 0, width, height, duration: 0 };
  return {
    width,
    height,
    loop: null,
    frames: [{ ...frame, blend: false, dispose: false, codec }],
  };
}

/** The structure of a WebP file; throws on anything else. */
export function webpStructure(data: Buffer): WebpStructure {
  if (
    data.length < 12 ||
    data.toString("latin1", 0, 4) !== "RIFF" ||
    data.toString("latin1", 8, 12) !== "WEBP"
  ) {
    throw new Error("not a WebP file");
  }
  const riffEnd = 8 + data.readUInt32LE(4);
  if (riffEnd > data.length) {
    throw new Error("truncated WebP file");
  }
  const parts = chunks(data.subarray(12, riffEnd));
  const header = parts.find((part) => part.id === "VP8X");
  if (!header) {
    const { width, height, codec } = bitstream(parts);
    return stillImage(width, height, codec);
  }
  if (header.body.length < 10) {
    throw new Error("invalid VP8X chunk");
  }
  const width = uint24(header.body, 4) + 1;
  const height = uint24(header.body, 7) + 1;
  const animation = parts.find((part) => part.id === "ANIM");
  const frames = parts
    .filter((part) => part.id === "ANMF")
    .map(({ body }) => {
      if (body.length < 16) {
        throw new Error("invalid ANMF chunk");
      }
      const flags = body[15]!;
      return {
        x: uint24(body, 0) * 2,
        y: uint24(body, 3) * 2,
        width: uint24(body, 6) + 1,
        height: uint24(body, 9) + 1,
        duration: uint24(body, 12),
        // Bit 1 set means "do not blend".
        blend: (flags & 0b10) === 0,
        dispose: (flags & 0b1) === 1,
        codec: bitstream(chunks(body.subarray(16))).codec,
      };
    });
  if (animation) {
    if (animation.body.length < 6) {
      throw new Error("invalid ANIM chunk");
    }
    if (frames.length === 0) {
      throw new Error("animated WebP without frames");
    }
    return { width, height, loop: animation.body.readUInt16LE(4), frames };
  }
  return stillImage(width, height, bitstream(parts).codec);
}

/**
 * Whether two WebP images hold the same animation: canvas, loop, and each
 * frame's duration and kind of compression (lossy or lossless). Where each
 * frame's rectangle sits, and whether a lossy one carries alpha, are the
 * encoder's own savings, which another version of libwebp may find otherwise
 * for the same frames: they are left out.
 */
export function sameAnimation(a: WebpStructure, b: WebpStructure): boolean {
  const shape = ({ width, height, loop, frames }: WebpStructure) =>
    JSON.stringify({
      width,
      height,
      loop,
      frames: frames.map(({ duration, codec }) => [duration, codec === "VP8L"]),
    });
  return shape(a) === shape(b);
}
