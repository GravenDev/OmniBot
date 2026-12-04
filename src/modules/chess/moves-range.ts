import type { Chess } from "chessops";
import type { PlyRange } from "./types.js";

export type MoveOrigin = Pick<Chess, "turn" | "fullmoves">;

interface MoveToken {
  move: number;
  color?: "w" | "b";
}

const TOKEN_RE = /^(\d+)([wbn])?$/;

function isFrenchLocale(locale?: string): boolean {
  return locale?.toLowerCase().startsWith("fr") ?? false;
}

function originOf(start?: MoveOrigin): { offset: number; baseMove: number } {
  return {
    offset: start?.turn === "black" ? 1 : 0,
    baseMove: start?.fullmoves ?? 1,
  };
}

/** `text` without the dots it ends with (`15.`, `15...`), in linear time. */
function withoutTrailingDots(text: string): string {
  let end = text.length;
  while (end > 0 && text[end - 1] === ".") end--;
  return text.slice(0, end);
}

function parseToken(raw: string, locale?: string): MoveToken | null {
  const normalized = withoutTrailingDots(raw.trim().toLowerCase());
  const match = TOKEN_RE.exec(normalized);
  if (!match) return null;
  const move = Number(match[1]);
  if (!Number.isInteger(move) || move < 1) return null;
  const suffix = match[2] as "w" | "b" | "n" | undefined;
  let color: "w" | "b" | undefined;
  if (suffix === "w") {
    color = "w";
  } else if (suffix === "n") {
    color = "b";
  } else if (suffix === "b") {
    color = isFrenchLocale(locale) ? "w" : "b";
  }
  return color ? { move, color } : { move };
}

function tokenToPly(
  token: MoveToken,
  isEnd: boolean,
  totalPlies: number,
  start?: MoveOrigin
): number | null {
  const { offset, baseMove } = originOf(start);
  const rel = token.move - baseMove;
  if (rel < 0) return null;
  const whitePly = rel * 2 + 1 - offset;
  const blackPly = rel * 2 + 2 - offset;
  if (token.color === "w") return whitePly >= 1 ? whitePly : null;
  if (token.color === "b") return blackPly;
  if (isEnd) {
    if (whitePly > totalPlies) return null;
    return Math.min(blackPly, totalPlies);
  }
  return Math.max(1, whitePly);
}

/**
 * Parses a move jump target into a 0-based ply (`0` = initial position,
 * `15` / `15w` = White's 15th move, `15b` = Black's 15th move), respecting the
 * starting FEN's turn and fullmove number when provided.
 */
export function parseMoveTarget(
  raw: string,
  totalPlies: number,
  start?: MoveOrigin,
  locale?: string
): number | null {
  const trimmed = raw.trim();
  if (trimmed === "0") return 0;
  const token = parseToken(trimmed, locale);
  if (!token) return null;
  const ply = tokenToPly(token, false, totalPlies, start);
  if (ply === null || ply < 1 || ply > totalPlies) return null;
  return ply;
}

/**
 * Parses a user-supplied animation range into an inclusive 1-based ply range.
 * Accepts:
 * - empty string → full game (`1..totalPlies`)
 * - single move (`15`, `15w`, `15b`, or `15b`/`15n` in French) → that full move or single half-move
 * - range (`11-15`, `11w-15w`, `11b-14w`, `11-`, `-15`)
 */
export function parsePlyRange(
  raw: string,
  totalPlies: number,
  start?: MoveOrigin,
  locale?: string
): PlyRange | null {
  if (totalPlies <= 0) return null;
  const trimmed = raw.trim();
  if (!trimmed) return { from: 1, to: totalPlies };

  const parts = trimmed.split(/(?:[-–—]|\.\.)/);
  if (parts.length > 2) return null;

  let from: number | null;
  let to: number | null;
  if (parts.length === 1) {
    const token = parseToken(parts[0]!, locale);
    if (!token) return null;
    from = tokenToPly(token, false, totalPlies, start);
    to = tokenToPly(token, true, totalPlies, start);
  } else {
    const startRaw = parts[0]!.trim();
    const endRaw = parts[1]!.trim();
    if (!startRaw && !endRaw) return null;
    const startToken = startRaw ? parseToken(startRaw, locale) : null;
    const endToken = endRaw ? parseToken(endRaw, locale) : null;
    if ((startRaw && !startToken) || (endRaw && !endToken)) return null;
    from = startToken ? tokenToPly(startToken, false, totalPlies, start) : 1;
    to = endToken ? tokenToPly(endToken, true, totalPlies, start) : totalPlies;
  }

  if (
    from === null ||
    to === null ||
    from < 1 ||
    from > totalPlies ||
    to < from ||
    to > totalPlies
  ) {
    return null;
  }
  return { from, to };
}

/** Formats a 1-based ply as `<move>w`/`<move>b` (or `<move>b`/`<move>n` in French). */
export function formatPly(
  ply: number,
  start?: MoveOrigin,
  locale?: string
): string {
  if (ply <= 0) return "0";
  const { offset, baseMove } = originOf(start);
  const slot = ply - 1 + offset;
  const move = baseMove + Math.floor(slot / 2);
  const fr = isFrenchLocale(locale);
  const whiteSuffix = fr ? "b" : "w";
  const blackSuffix = fr ? "n" : "b";
  return slot % 2 === 0 ? `${move}${whiteSuffix}` : `${move}${blackSuffix}`;
}

/**
 * Compact display for an active animation range, or `null` when it covers the
 * entire game.
 */
export function formatPlyRange(
  range: PlyRange | undefined,
  totalPlies: number,
  start?: MoveOrigin,
  locale?: string
): string | null {
  if (!range || (range.from === 1 && range.to >= totalPlies)) return null;
  const { offset, baseMove } = originOf(start);
  const startSlot = range.from - 1 + offset;
  const endSlot = range.to - 1 + offset;
  const startMove = baseMove + Math.floor(startSlot / 2);
  const endMove = baseMove + Math.floor(endSlot / 2);
  const startIsWhite = startSlot % 2 === 0;
  const endIsBlack = endSlot % 2 === 1;
  if (startIsWhite && (endIsBlack || range.to === totalPlies)) {
    return startMove === endMove ? `${startMove}` : `${startMove}–${endMove}`;
  }
  const startLabel = formatPly(range.from, start, locale);
  const endLabel = formatPly(range.to, start, locale);
  return startLabel === endLabel ? startLabel : `${startLabel}–${endLabel}`;
}
