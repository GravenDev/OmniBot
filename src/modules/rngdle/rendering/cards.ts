import type { Image, SKRSContext2D } from "@napi-rs/canvas";
import { drawCircularImage, PALETTE, rgb } from "#lib/images/imaging.js";
import {
  drawPanel,
  drawPanelTitle,
  drawText,
  measureText,
  PANEL_PADDING,
  renderStatCard,
  type CardAside,
  type StatBox,
} from "#lib/images/stat-card.js";
import { formatInteger } from "#lib/text/format.js";
import {
  TIER_COLORS,
  TIER_ODDS,
  TIERS,
  type Tier,
  type TierOrError,
} from "#modules/rngdle/scoring/score-table.js";
import { formatEp } from "./format.js";
import { ACCENT } from "./theme.js";

const HIGHLIGHTED_TIERS = new Set<TierOrError>([
  "MYTHIC",
  "ANOMALY",
  "EPIC",
  "RARE",
  "TRASH",
]);
const BREAKDOWN_TIERS = [...TIERS].reverse();
const BREAKDOWN_TOP = 52;
const BREAKDOWN_BOTTOM = 18;
const BAR_HEIGHT = 10;
const SHORTFALL_ALPHA = 0.45;
const MAX_DEVIATION = 2;
const PRIOR_DRAWS = 2;
const MARKER_WIDTH = 2;
const MARKER_OVERHANG = 4;
const LEGEND_Y = 20;
const LEGEND_GAP = 6;
const LEADER_BORDER = 2;
const MAX_LEADERS = 3;
const SERVER_STATS_WIDTH = 1200;

export interface BreakdownSizes {
  width: number;
  label: number;
  labelWidth: number;
  count: number;
  countWidth: number;
  expected: number;
  expectedWidth: number;
  legend: number;
  leader: number;
  leaderStep: number;
}

export const PROFILE_BREAKDOWN: BreakdownSizes = {
  width: 390,
  label: 17,
  labelWidth: 118,
  count: 17,
  countWidth: 50,
  expected: 14,
  expectedWidth: 56,
  legend: 14,
  leader: 22,
  leaderStep: 14,
};

const SERVER_BREAKDOWN: BreakdownSizes = {
  width: 660,
  label: 19,
  labelWidth: 140,
  count: 22,
  countWidth: 80,
  expected: 17,
  expectedWidth: 76,
  legend: 16,
  leader: 24,
  leaderStep: 16,
};

interface Roll {
  number: number;
  score: number;
  tier: TierOrError;
}

export interface ProfileRoll extends Roll {
  dateText: string;
}

export interface ProfileImageData {
  username: string;
  avatar: Image | null;
  serverRank: number;
  totalPlayers: number;
  best: ProfileRoll;
  worst: ProfileRoll;
  totalRolls: number;
  averageScore: number;
  averageTier: TierOrError;
  maxBadges: number;
  totalScore: number;
  currentStreak: number;
  bestStreak: number;
  tierCounts: Record<Tier, number>;
}

export interface ProfileLabels {
  // The locale of the numbers drawn on the card.
  locale: string;
  bestRoll: string;
  worstRoll: string;
  roll: (number: string) => string;
  averageOver: (count: number) => string;
  averageScore: string;
  streak: string;
  streakValue: (count: number) => string;
  streakRecord: (count: number) => string;
  maxBadges: string;
  maxBadgesValue: (count: number) => string;
  overallScore: string;
  tierBreakdown: string;
  expected: string;
  expectedCount: (value: number) => string;
}

export interface ServerStatsRoll extends Roll {
  playerName: string;
  avatar: Image | null;
}

export interface ServerStatsImageData {
  icon: Image | null;
  best: ServerStatsRoll;
  worst: ServerStatsRoll;
  totalRolls: number;
  averageScore: number;
  averageTier: TierOrError;
  overallScore: number;
  tierCounts: Record<Tier, number>;
  tierLeaders: Record<Tier, (Image | null)[]>;
}

export interface ServerStatsLabels {
  // The locale of the numbers drawn on the card.
  locale: string;
  title: string;
  bestRoll: string;
  worstRoll: string;
  by: (name: string) => string;
  roll: (number: string) => string;
  totalRolls: string;
  averageScore: string;
  overallScore: string;
  tierBreakdown: string;
  expected: string;
  expectedCount: (value: number) => string;
}

function scoreBox(
  title: string,
  score: number,
  tier: TierOrError,
  locale: string
): StatBox {
  return {
    title,
    value: formatEp(score, locale),
    color: TIER_COLORS[tier],
    highlight: HIGHLIGHTED_TIERS.has(tier),
  };
}

function drawLeaders(
  ctx: SKRSContext2D,
  leaders: (Image | null)[],
  x: number,
  centerY: number,
  size: number,
  step: number
): void {
  const radius = size / 2;
  const top = centerY - radius;
  for (let index = leaders.length - 1; index >= 0; index--) {
    const left = x + index * step;
    ctx.beginPath();
    ctx.arc(left + radius, centerY, radius + LEADER_BORDER, 0, Math.PI * 2);
    ctx.fillStyle = rgb(PALETTE.box);
    ctx.fill();
    drawCircularImage(ctx, leaders[index] ?? null, left, top, size);
  }
}

function deviation(count: number, expected: number): number {
  const ratio = (count + PRIOR_DRAWS) / (expected + PRIOR_DRAWS);
  return Math.max(-1, Math.min(1, Math.log2(ratio) / MAX_DEVIATION));
}

function drawMarker(ctx: SKRSContext2D, x: number, centerY: number): void {
  const height = BAR_HEIGHT + MARKER_OVERHANG * 2;
  ctx.fillStyle = rgb(PALETTE.text);
  ctx.fillRect(
    x - MARKER_WIDTH / 2,
    centerY - height / 2,
    MARKER_WIDTH,
    height
  );
}

export function tierBreakdown(
  title: string,
  expectedLabel: string,
  formatExpected: (value: number) => string,
  locale: string,
  counts: Record<Tier, number>,
  sizes: BreakdownSizes,
  leaders?: Record<Tier, (Image | null)[]>
): CardAside {
  const leadersWidth = leaders
    ? sizes.leader + (MAX_LEADERS - 1) * sizes.leaderStep + 8
    : 0;
  return {
    width: sizes.width,
    draw(ctx, x, y, width, height) {
      drawPanel(ctx, x, y, width, height);
      drawPanelTitle(ctx, title, x, y);

      const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
      const step =
        (height - BREAKDOWN_TOP - BREAKDOWN_BOTTOM) / BREAKDOWN_TIERS.length;
      const labelX = x + PANEL_PADDING;
      const barX = labelX + sizes.labelWidth;
      const expectedRight = x + width - PANEL_PADDING - leadersWidth;
      const valueRight = expectedRight - sizes.expectedWidth;
      const barWidth = valueRight - sizes.countWidth - barX;
      const half = barWidth / 2;
      const centerX = barX + half;

      if (total > 0) {
        const legendX =
          expectedRight - measureText(ctx, expectedLabel, sizes.legend);
        drawText(
          ctx,
          expectedLabel,
          legendX,
          y + LEGEND_Y,
          sizes.legend,
          PALETTE.subtext
        );
        ctx.fillStyle = rgb(PALETTE.subtext);
        ctx.fillRect(
          legendX - LEGEND_GAP - MARKER_WIDTH,
          y + LEGEND_Y,
          MARKER_WIDTH,
          sizes.legend
        );
      }

      BREAKDOWN_TIERS.forEach((tier, index) => {
        const count = counts[tier] ?? 0;
        const centerY = y + BREAKDOWN_TOP + step * (index + 0.5);
        const color = count > 0 ? TIER_COLORS[tier] : PALETTE.subtext;
        const labelTop = centerY - sizes.label * 0.62;
        drawText(ctx, tier, labelX, labelTop, sizes.label, color);

        ctx.beginPath();
        ctx.roundRect(barX, centerY - BAR_HEIGHT / 2, barWidth, BAR_HEIGHT, 5);
        ctx.fillStyle = rgb(PALETTE.track);
        ctx.fill();

        const expected = total * TIER_ODDS[tier];
        if (total > 0) {
          const offset = deviation(count, expected) * half;
          if (offset !== 0) {
            ctx.globalAlpha = offset > 0 ? 1 : SHORTFALL_ALPHA;
            ctx.fillStyle = rgb(TIER_COLORS[tier]);
            ctx.fillRect(
              Math.min(centerX, centerX + offset),
              centerY - BAR_HEIGHT / 2,
              Math.abs(offset),
              BAR_HEIGHT
            );
            ctx.globalAlpha = 1;
          }

          const expectedText = formatExpected(expected);
          drawText(
            ctx,
            expectedText,
            expectedRight - measureText(ctx, expectedText, sizes.expected),
            centerY - sizes.expected * 0.62,
            sizes.expected,
            PALETTE.subtext
          );
        }
        drawMarker(ctx, centerX, centerY);

        const text = formatInteger(count, locale);
        drawText(
          ctx,
          text,
          valueRight - measureText(ctx, text, sizes.count),
          centerY - sizes.count * 0.62,
          sizes.count,
          total > 0 && count > expected ? TIER_COLORS[tier] : PALETTE.subtext
        );

        if (leaders) {
          const tierLeaders = (leaders[tier] ?? []).slice(0, MAX_LEADERS);
          drawLeaders(
            ctx,
            tierLeaders,
            expectedRight + 12,
            centerY,
            sizes.leader,
            sizes.leaderStep
          );
        }
      });
    },
  };
}

export function renderProfile(
  data: ProfileImageData,
  labels: ProfileLabels
): Promise<Buffer> {
  const rollBox = (title: string, roll: ProfileRoll): StatBox => ({
    ...scoreBox(title, roll.score, roll.tier, labels.locale),
    subtext: `${labels.roll(formatInteger(roll.number, labels.locale))} · ${roll.dateText}`,
  });
  return renderStatCard({
    accent: ACCENT,
    image: data.avatar,
    title: data.username,
    rank: { position: data.serverRank, total: data.totalPlayers },
    rows: [
      [
        rollBox(labels.bestRoll, data.best),
        rollBox(labels.worstRoll, data.worst),
      ],
      [
        {
          ...scoreBox(
            labels.averageScore,
            data.averageScore,
            data.averageTier,
            labels.locale
          ),
          subtext: labels.averageOver(data.totalRolls),
        },
        {
          title: labels.overallScore,
          value: formatEp(data.totalScore, labels.locale),
        },
      ],
      [
        {
          title: labels.streak,
          value: labels.streakValue(data.currentStreak),
          subtext: labels.streakRecord(data.bestStreak),
        },
        {
          title: labels.maxBadges,
          value: labels.maxBadgesValue(data.maxBadges),
        },
      ],
    ],
    aside: tierBreakdown(
      labels.tierBreakdown,
      labels.expected,
      labels.expectedCount,
      labels.locale,
      data.tierCounts,
      PROFILE_BREAKDOWN
    ),
  });
}

export function renderServerStats(
  data: ServerStatsImageData,
  labels: ServerStatsLabels
): Promise<Buffer> {
  const rollBox = (title: string, roll: ServerStatsRoll): StatBox => ({
    ...scoreBox(title, roll.score, roll.tier, labels.locale),
    subtext: `${labels.roll(formatInteger(roll.number, labels.locale))} · ${labels.by(roll.playerName)}`,
    avatar: roll.avatar,
  });
  return renderStatCard({
    accent: ACCENT,
    width: SERVER_STATS_WIDTH,
    image: data.icon,
    title: labels.title,
    rows: [
      [
        rollBox(labels.bestRoll, data.best),
        rollBox(labels.worstRoll, data.worst),
      ],
      [
        scoreBox(
          labels.averageScore,
          data.averageScore,
          data.averageTier,
          labels.locale
        ),
        {
          title: labels.overallScore,
          value: formatEp(data.overallScore, labels.locale),
        },
      ],
      [
        {
          title: labels.totalRolls,
          value: formatInteger(data.totalRolls, labels.locale),
        },
      ],
    ],
    aside: tierBreakdown(
      labels.tierBreakdown,
      labels.expected,
      labels.expectedCount,
      labels.locale,
      data.tierCounts,
      SERVER_BREAKDOWN,
      data.tierLeaders
    ),
  });
}
