import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  type Image,
  type SKRSContext2D,
  createCanvas,
  GlobalFonts,
  loadImage,
} from "@napi-rs/canvas";
import type { User } from "discord.js";
import { loggerMaker } from "#lib/runtime/logger.js";

const logger = loggerMaker("imaging");

const AVATAR_TIMEOUT_MS = 5_000;
const ASSETS = new URL("./assets/", import.meta.url);

export const FONT = "Outfit";

export type Rgb = readonly [number, number, number];

export const PALETTE = {
  background: [25, 25, 25],
  header: [50, 50, 50],
  rowOdd: [45, 45, 45],
  box: [35, 35, 35],
  border: [52, 52, 52],
  separator: [80, 80, 80],
  track: [50, 50, 50],
  text: [255, 255, 255],
  title: [200, 200, 200],
  subtext: [170, 170, 170],
  placeholder: [120, 120, 120],
} as const satisfies Record<string, Rgb>;

export const DEFAULT_ACCENT: Rgb = [124, 140, 255];

const ACCENT_LINE = 3;
const RING_WIDTH = 4;
const HIGHLIGHT_ALPHA = 0.08;
const HIGHLIGHT_EDGE = 5;

export function rgb([r, g, b]: Rgb): string {
  return `rgb(${r}, ${g}, ${b})`;
}

/** Numbers in [0, 1) from a seed: the same seed always gives the same image. */
export function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

// The system's colour emoji font, if any: the bundled fonts have no emoji, and
// member names often do. The Docker image installs font-noto-emoji.
const EMOJI_FONT = "Emoji";
const EMOJI_FONT_FILES = [
  "/usr/share/fonts/noto/NotoColorEmoji.ttf",
  "/usr/share/fonts/truetype/noto/NotoColorEmoji.ttf",
  "/usr/share/fonts/noto-emoji/NotoColorEmoji.ttf",
  "C:/Windows/Fonts/seguiemj.ttf",
  "/System/Library/Fonts/Apple Color Emoji.ttc",
];

let emojiFallback: string | undefined;

/** `, Emoji` when an emoji font is found, so that glyphs missing from the font fall back to it. */
function emojiFamily(): string {
  if (emojiFallback === undefined) {
    const file = EMOJI_FONT_FILES.find((path) => existsSync(path));
    if (file) {
      registerFont(pathToFileURL(file), EMOJI_FONT);
    }
    emojiFallback = file ? `, ${EMOJI_FONT}` : "";
  }
  return emojiFallback;
}

export function font(size: number, family: string = FONT): string {
  return `${size}px ${family}${emojiFamily()}`;
}

// Look-alikes of `|` that channel and member names use as separators
// (`🎪｜le-jeu-des-4h`, `❔︱c︱cpp︱rust`): neither Outfit nor the emoji font
// has them, so they would be drawn as crossed squares. Covering U+FF5C or
// U+FE31 would take a CJK font. The fullwidth ones span a whole em, so they
// keep a space on each side.
const FULLWIDTH_BARS = /\s*[｜︱]\s*/gu;
const NARROW_BARS = /[ǀ∣⏐│┃]/gu;

/** The text with the glyphs the fonts lack swapped for ones they have, for display only. */
export function drawableText(text: string): string {
  return text.replace(FULLWIDTH_BARS, " | ").replace(NARROW_BARS, "|");
}

const registeredFonts = new Set<string>();

export function registerFont(file: URL, family: string): void {
  if (registeredFonts.has(family)) {
    return;
  }
  GlobalFonts.registerFromPath(fileURLToPath(file), family);
  registeredFonts.add(family);
}

const imageCache = new Map<string, Promise<Image>>();

export function loadAsset(file: URL): Promise<Image> {
  const key = file.href;
  let image = imageCache.get(key);
  if (!image) {
    image = loadImage(fileURLToPath(file));
    imageCache.set(key, image);
    image.catch(() => imageCache.delete(key));
  }
  return image;
}

export function loadMedals(): Promise<Image[]> {
  return Promise.all(
    ["gold", "silver", "bronze"].map((medal) =>
      loadAsset(new URL(`medal_${medal}.png`, ASSETS))
    )
  );
}

export async function fetchImage(url: string | null): Promise<Image | null> {
  if (!url) {
    return null;
  }
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(AVATAR_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return await loadImage(Buffer.from(await response.arrayBuffer()));
  } catch (err) {
    logger.warn({ err }, `Could not fetch image | url = ${url.split("?")[0]}`);
    return null;
  }
}

export function fetchAvatar(
  user: Pick<User, "displayAvatarURL">,
  size: 64 | 128 | 256 = 128
): Promise<Image | null> {
  return fetchImage(user.displayAvatarURL({ extension: "png", size }));
}

function fillBand(
  ctx: SKRSContext2D,
  color: Rgb,
  top: number,
  bottom: number
): void {
  ctx.fillStyle = rgb(color);
  ctx.fillRect(0, top, ctx.canvas.width, bottom - top + 1);
}

export function createBoard(
  width: number,
  height: number,
  headerHeight: number,
  accent: Rgb = DEFAULT_ACCENT
): SKRSContext2D {
  registerFont(new URL("outfit.ttf", ASSETS), FONT);
  const ctx = createCanvas(width, height).getContext("2d");
  fillBand(ctx, PALETTE.background, 0, height - 1);
  fillBand(ctx, PALETTE.header, 0, headerHeight - 1);
  fillBand(ctx, accent, headerHeight - ACCENT_LINE, headerHeight - 1);
  return ctx;
}

export function drawHighlight(
  ctx: SKRSContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  color: Rgb,
  {
    radius = 0,
    edge = "left",
  }: { radius?: number; edge?: "left" | "right" } = {}
): void {
  // Relative to the current opacity, so a dimmed item keeps a dimmed tint.
  const opacity = ctx.globalAlpha;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  ctx.clip();
  ctx.fillStyle = rgb(color);
  ctx.globalAlpha = opacity * HIGHLIGHT_ALPHA;
  ctx.fillRect(x, y, width, height);
  ctx.globalAlpha = opacity;
  const edgeX = edge === "left" ? x : x + width - HIGHLIGHT_EDGE;
  ctx.fillRect(edgeX, y, HIGHLIGHT_EDGE, height);
  ctx.restore();
}

export function drawPortrait(
  ctx: SKRSContext2D,
  image: Image | null,
  x: number,
  y: number,
  size: number,
  ring: Rgb
): void {
  ctx.beginPath();
  ctx.arc(x + size / 2, y + size / 2, size / 2 + RING_WIDTH, 0, Math.PI * 2);
  ctx.fillStyle = rgb(ring);
  ctx.fill();
  drawCircularImage(ctx, image, x, y, size);
}

export function drawCircularImage(
  ctx: SKRSContext2D,
  image: Image | null,
  x: number,
  y: number,
  size: number
): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  if (image) {
    ctx.drawImage(image, x, y, size, size);
  } else {
    ctx.fillStyle = rgb(PALETTE.placeholder);
    ctx.fillRect(x, y, size, size);
  }
  ctx.restore();
}

export interface PortraitStack {
  /** Portraits drawn before the "+N" bubble, which counts the others. */
  shown: number;
  centerX: number;
  centerY: number;
  size: number;
  /** From one portrait's left edge to the next: less than `size` overlaps them. */
  step: number;
  ring: Rgb;
  /** Font size of the "+N". */
  countSize: number;
}

/** Overlapping portraits, centred on a point, then a "+N" bubble for the others. */
export function drawPortraitStack(
  ctx: SKRSContext2D,
  avatars: readonly (Image | null)[],
  { shown, centerX, centerY, size, step, ring, countSize }: PortraitStack
): void {
  const drawn = avatars.slice(0, shown);
  const others = avatars.length - drawn.length;
  const count = drawn.length + (others > 0 ? 1 : 0);
  const left = centerX - (size + step * (count - 1)) / 2;
  const top = centerY - size / 2;
  drawn.forEach((avatar, index) =>
    drawPortrait(ctx, avatar, left + index * step, top, size, ring)
  );
  if (others > 0) {
    const x = left + drawn.length * step;
    // Darker than a missing avatar, so that it does not read as a member.
    drawPortrait(ctx, null, x, top, size, ring);
    ctx.beginPath();
    ctx.arc(x + size / 2, centerY, size / 2, 0, Math.PI * 2);
    ctx.fillStyle = rgb(PALETTE.header);
    ctx.fill();
    ctx.font = font(countSize);
    ctx.fillStyle = rgb(ring);
    ctx.textAlign = "center";
    fillTextCentered(ctx, `+${others}`, x + size / 2, centerY);
    ctx.textAlign = "left";
  }
}

export function fillTextCentered(
  ctx: SKRSContext2D,
  text: string,
  x: number,
  centerY: number
): void {
  ctx.textBaseline = "alphabetic";
  const capHeight = ctx.measureText("H").actualBoundingBoxAscent;
  ctx.fillText(text, x, Math.round(centerY + capHeight / 2));
}

export function fillTextAnchored(
  ctx: SKRSContext2D,
  text: string,
  x: number,
  y: number,
  anchor: "top" | "ascender" = "top"
): void {
  ctx.textBaseline = "alphabetic";
  const metrics = ctx.measureText(text);
  const ascent =
    anchor === "top"
      ? metrics.actualBoundingBoxAscent
      : metrics.fontBoundingBoxAscent;
  ctx.fillText(text, x, y + ascent);
}
