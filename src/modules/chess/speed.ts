import type { TFunction } from "#lib/text/i18n.js";

export type Speed = "bullet" | "blitz" | "courte" | "rapide" | "classique";

const API_SPEEDS: Record<string, Speed> = {
  bullet: "bullet",
  blitz: "blitz",
  rapid: "courte",
  classical: "classique",
  daily: "classique",
};

/** Seconds of the base clock, or -1 when the tag is absent. */
export function baseSeconds(timeControl: string): number {
  const [rawBase = "", rawInc = ""] = timeControl.split("+");
  const trimmedBase = rawBase.trim();
  if (!trimmedBase) return -1;
  const base = Number(trimmedBase);
  if (!Number.isFinite(base) || base < 0) return -1;
  if (base === 0) {
    const trimmedInc = rawInc.trim();
    const inc = Number(trimmedInc);
    return trimmedInc !== "" && Number.isFinite(inc) && inc > 0 ? 0 : -1;
  }
  return base;
}

/**
 * `3+2` is a Blitz, `10+5` a Courte: the French labels follow the base
 * clock, the increment only refines very short games.
 */
export function speedOf(timeControl: string, apiSpeed?: string): Speed {
  const fromApi = apiSpeed ? API_SPEEDS[apiSpeed.toLowerCase()] : undefined;
  if (fromApi) return fromApi;

  const base = baseSeconds(timeControl);
  if (base < 0) return "classique";
  if (base < 120) return "bullet";
  if (base < 480) return "blitz";
  if (base < 1500) return "courte";
  if (base < 3600) return "rapide";
  return "classique";
}

const DAY_SECONDS = 86_400;

/**
 * `180+2` reads `3+2`. Chess.com writes a daily game as one move per so many
 * seconds (`1/259200`): that clock is counted in days.
 */
export function formatTimeControl(timeControl: string, t: TFunction): string {
  const perMove = /^1\/(\d+)$/.exec(timeControl)?.[1];
  if (perMove) {
    const days = Math.max(1, Math.round(Number(perMove) / DAY_SECONDS));
    return t("clock.days", { count: days });
  }
  const [rawBase, rawIncrement] = timeControl.split("+");
  const base = Number(rawBase ?? "");
  const increment = Number(rawIncrement ?? 0);
  if (!Number.isFinite(base) || base < 0) return timeControl || "?";
  if (base === 0) {
    return Number.isFinite(increment) && increment > 0
      ? `0+${increment}`
      : timeControl || "?";
  }
  let baseLabel: string;
  if (base % 60 === 0) {
    baseLabel = String(base / 60);
  } else if (base < 60) {
    baseLabel = `${base}s`;
  } else {
    baseLabel = `${Math.floor(base / 60)}m${base % 60}s`;
  }
  return increment > 0 ? `${baseLabel}+${increment}` : baseLabel;
}
