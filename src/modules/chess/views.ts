import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  type MessageMentionOptions,
  escapeMarkdown,
} from "discord.js";
import type { Evaluation } from "wintrchess/engine";
import { getWinPercent } from "wintrchess/engine";
import { NO_MENTIONS } from "#lib/discord/mentions.js";
import { pageRow } from "#lib/discord/pagination.js";
import type { TFunction } from "#lib/text/i18n.js";
import { truncate } from "#lib/text/markdown.js";
import {
  type AnimationRenderer,
  animationPlies,
} from "#modules/chess/rendering/animate.js";
import { renderBoard } from "#modules/chess/rendering/board.js";
import { ACCENT, ERROR_COLOR } from "#modules/chess/rendering/theme.js";
import type { LinkedAccounts } from "#modules/chess/services/account.service.js";
import type { RatingEmojis } from "#modules/chess/services/rating-emojis.service.js";
import { isChessSite, SITE_NAMES } from "#modules/chess/sites/sources.js";
import type { ChessSite } from "#modules/chess/types.js";
import { formatPlyRange } from "./moves-range.js";
import { OUTCOME_EMOJI, playerSide, requestedPlayerOf } from "./ratings.js";
import { formatTimeControl, speedOf } from "./speed.js";
import {
  isAnalysable,
  type ChessSession,
  type ChessSide,
  type ChessView,
  type GameAnalysis,
  type GameSummary,
} from "./types.js";

export const GAMES_PER_PAGE = 5;

/**
 * Usernames are short, but a pasted PGN may carry any tag: a name past this
 * would push the message over Discord's text limit.
 */
const MAX_NAME_LENGTH = 64;

/** A player's name, shortened and escaped for a message. */
export function playerLabel(name: string): string {
  return escapeMarkdown(truncate(name, MAX_NAME_LENGTH));
}

export const PUBLIC_FLAGS = MessageFlags.IsComponentsV2;
export const EPHEMERAL_FLAGS =
  MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral;
export type ChessMessageFlags =
  | MessageFlags.IsComponentsV2
  | typeof EPHEMERAL_FLAGS;

interface ChessMessageBody {
  components: (ContainerBuilder | ActionRowBuilder<ButtonBuilder>)[];
  files?: AttachmentBuilder[];
  allowedMentions: MessageMentionOptions;
}

export interface ChessMessage extends ChessMessageBody {
  flags: ChessMessageFlags;
}

export interface ChessEditMessage extends ChessMessageBody {
  flags: MessageFlags.IsComponentsV2;
}

// Plain Unicode emojis: the action buttons need no application emoji, unlike
// the classification badges which do.
const ACTION_EMOJIS = {
  board: "♟️",
  analyse: "🔍",
  report: "📊",
  otherSide: "🔄",
  play: "▶",
  pause: "⏸",
  animate: "🎬",
  stopAnimate: "⏹",
  range: "✂️",
  jump: "🎯",
  flip: "⟲",
} as const;

/** Action button currently processing in the background (disabled + "En cours…"). */
export type BusyAction = "board" | "analyse" | "report" | "animate";

/** How a board view is drawn beyond what the session stores. */
export interface BoardOptions {
  /** Autoplay runs: the toggle offers to pause rather than to play. */
  playing?: boolean;
  /** Action button currently processing in the background. */
  busy?: BusyAction;
}

export function flagsFor(ephemeral: boolean): ChessMessageFlags {
  return ephemeral ? EPHEMERAL_FLAGS : PUBLIC_FLAGS;
}

/**
 * Appends a transient notice below an existing chess message. The view and
 * its action buttons stay in place; the caller removes the notice by editing
 * the message back to its normal form.
 */
export function withNotice(
  message: ChessMessage,
  content: string
): ChessMessage {
  return {
    ...message,
    components: [...message.components, textContainer(content)],
  };
}

/** One line of text in an accented container: statuses, notices, errors. */
function textContainer(content: string, accent = ACCENT): ContainerBuilder {
  return new ContainerBuilder()
    .setAccentColor(accent)
    .addTextDisplayComponents((text) => text.setContent(content));
}

function textMessage(content: string, accent = ACCENT): ChessMessage {
  return {
    components: [textContainer(content, accent)],
    flags: EPHEMERAL_FLAGS,
    allowedMentions: NO_MENTIONS,
  };
}

/** Edits keep the original visibility; only the Components V2 flag changes. */
export function editable(message: ChessMessage): ChessEditMessage {
  return { ...message, files: message.files ?? [], flags: PUBLIC_FLAGS };
}

function sourceLabel(source: GameSummary["source"]): string {
  return isChessSite(source) ? SITE_NAMES[source] : source.toUpperCase();
}

function dateLabel(playedAt: Date | null, locale: string): string {
  if (!playedAt) return "?";
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(
    playedAt
  );
}

/** The formula is unbounded; a display cannot be negative or over 100. */
function accuracy(value: number): number {
  return Math.min(100, Math.max(0, value));
}

const GAUGE_CELLS = 16;

/** White's share of the win probability, as a plain horizontal bar. */
function advantageGauge(evaluation: Evaluation): string {
  const white = Math.round(getWinPercent(evaluation, "white") * GAUGE_CELLS);
  return "⬜".repeat(white) + "⬛".repeat(GAUGE_CELLS - white);
}

function evaluationLabel(
  evaluation: Evaluation,
  t: TFunction,
  checkmateWinner?: ChessSide
): string {
  if (evaluation.type === "mate") {
    // A final `mate 0` carries no winner: the side to move is the one mated.
    if (checkmateWinner) {
      return t(
        checkmateWinner === "white"
          ? "analyse.checkmateWhite"
          : "analyse.checkmateBlack"
      );
    }
    const moves = Math.abs(evaluation.value);
    return t(
      evaluation.value >= 0 ? "analyse.mateWhite" : "analyse.mateBlack",
      { moves: String(moves) }
    );
  }
  // Rounded first: -4 centipawns reads "0.0", not "-0.0".
  const pawns = Math.round(evaluation.value / 10) / 10;
  if (pawns === 0) return "0.0";
  return `${pawns > 0 ? "+" : ""}${pawns.toFixed(1)}`;
}

function gameLine(
  game: GameSummary,
  t: TFunction,
  locale: string,
  requestedPlayer?: string
): string {
  const speed = t(`speed.${game.speed}`);
  const when = game.ongoing
    ? t("list.ongoing")
    : dateLabel(game.playedAt, locale);
  return [
    `${resultFor(game, requestedPlayer)} **${playerLabel(game.white)} – ${playerLabel(game.black)}**`,
    `-# ${speed} ${formatTimeControl(game.timeControl, t)} · ${when}`,
  ].join("\n");
}

/** The outcome is read from the account behind the request, not from White. */
function resultFor(game: GameSummary, requestedPlayer?: string): string {
  const playedAs = playerSide(game, requestedPlayer);
  if (!playedAs || game.result === "unknown") return OUTCOME_EMOJI.unknown;
  if (game.result === "draw") return OUTCOME_EMOJI.draw;
  return game.result === playedAs ? OUTCOME_EMOJI.win : OUTCOME_EMOJI.loss;
}

function sourcesLabel(games: readonly GameSummary[]): string {
  const unique = new Set(games.map((game) => sourceLabel(game.source)));
  return unique.size > 0 ? Array.from(unique).join(" · ") : "PGN";
}

/** Names the linked sites whose games could not be read. */
export function unavailableNotice(
  sources: readonly ChessSite[],
  t: TFunction
): string {
  return t("list.unavailable", {
    sources: sources.map((source) => SITE_NAMES[source]).join(", "),
  });
}

export function listMessage(
  session: ChessSession,
  t: TFunction,
  locale: string
) {
  const pageCount = Math.max(
    1,
    Math.ceil(session.games.length / GAMES_PER_PAGE)
  );
  const current = Math.min(Math.max(session.page, 1), pageCount);
  const container = new ContainerBuilder()
    .setAccentColor(ACCENT)
    .addTextDisplayComponents((text) =>
      text.setContent(
        [
          `## ${t("list.title")}`,
          t("list.subtitle", {
            source: sourcesLabel(session.games),
            count: String(session.games.length),
          }),
          ...(session.unavailableSites?.length
            ? [`-# ${unavailableNotice(session.unavailableSites, t)}`]
            : []),
        ].join("\n")
      )
    );

  const start = (current - 1) * GAMES_PER_PAGE;
  session.games.slice(start, start + GAMES_PER_PAGE).forEach((game, offset) => {
    if (offset > 0) {
      container.addSeparatorComponents((separator) =>
        separator.setDivider(true)
      );
    }
    const index = start + offset;
    const watchable =
      session.mode === "view" &&
      !!game.ongoing &&
      !!game.url &&
      isChessSite(game.source);
    container.addSectionComponents((section) =>
      section
        .addTextDisplayComponents((text) =>
          text.setContent(
            gameLine(game, t, locale, requestedPlayerOf(session, game))
          )
        )
        .setButtonAccessory(
          new ButtonBuilder()
            .setCustomId(
              watchable
                ? `chess-watch:${session.id}:${index}`
                : `chess-pick:${session.id}:${index}`
            )
            .setLabel(t(watchable ? "list.watch" : "list.view"))
            .setStyle(watchable ? ButtonStyle.Success : ButtonStyle.Primary)
        )
    );
  });

  container.addActionRowComponents(
    pageRow(
      t,
      (target) => `chess-list:${session.id}:${target}`,
      current,
      pageCount,
      "list.page",
      { previousLabel: "<", nextLabel: ">" }
    )
  );

  return {
    components: [container],
    flags: EPHEMERAL_FLAGS,
    allowedMentions: NO_MENTIONS,
  };
}

/** The five movement buttons, inside the board container. */
export type NavigationAction = "first" | "prev" | "flip" | "next" | "last";

/** The buttons that move through the game, as opposed to flipping it. */
export type MoveAction = Exclude<NavigationAction, "flip">;

export function isMoveAction(action: string | undefined): action is MoveAction {
  return (
    action === "first" ||
    action === "prev" ||
    action === "next" ||
    action === "last"
  );
}

/** The ply a movement button leads to, in a game of `total` plies. */
export function movePly(
  total: number,
  ply: number,
  action: MoveAction
): number {
  if (action === "first") return 0;
  if (action === "last") return total;
  if (action === "prev") return Math.max(0, ply - 1);
  return Math.min(total, ply + 1);
}

const NAVIGATION_LABELS: Record<NavigationAction, string> = {
  first: "⏮",
  prev: "<",
  flip: "⟲",
  next: ">",
  last: "⏭",
};

/**
 * ⏮ < > ⏭ around the shown ply, with ⟲ in the middle when the board can
 * be flipped. Shared by the viewer and the live board.
 */
export function navigationRow(
  customId: (action: NavigationAction) => string,
  ply: number,
  total: number,
  flippable: boolean
) {
  const actions: NavigationAction[] = flippable
    ? ["first", "prev", "flip", "next", "last"]
    : ["first", "prev", "next", "last"];
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    actions.map((action) =>
      new ButtonBuilder()
        .setCustomId(customId(action))
        .setLabel(NAVIGATION_LABELS[action])
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(
          ((action === "first" || action === "prev") && ply <= 0) ||
            ((action === "next" || action === "last") && ply >= total)
        )
    )
  );
}

function boardRow(session: ChessSession) {
  return navigationRow(
    (action) => `chess-nav:${session.id}:${action}`,
    session.ply,
    session.parsed?.steps.length ?? 0,
    true
  );
}

/** The players, the subtitle and the board image: every board's frame. */
export function boardFrame(
  title: string,
  subtitle: string,
  image: string
): ContainerBuilder {
  return new ContainerBuilder()
    .setAccentColor(ACCENT)
    .addTextDisplayComponents((text) =>
      text.setContent(`## ${title}\n-# ${subtitle}`)
    )
    .addSeparatorComponents((separator) => separator.setDivider(true))
    .addMediaGalleryComponents((media) =>
      media.addItems((item) => item.setURL(`attachment://${image}`))
    );
}

/**
 * Plays the game a ply at a time, or pauses it. It sits with the view
 * switchers: the navigation row inside the container already holds Discord's
 * five buttons.
 */
function autoplayButton(
  session: ChessSession,
  t: TFunction,
  playing: boolean,
  busy?: BusyAction
) {
  const action = playing ? "pause" : "play";
  const label = t(playing ? "viewer.pause" : "viewer.play");
  return (
    new ButtonBuilder()
      .setCustomId(`chess-autoplay:${session.id}:${action}`)
      .setLabel(`${ACTION_EMOJIS[action]} ${label}`)
      .setStyle(ButtonStyle.Secondary)
      // Off while an animation is made: it would play on the animated board.
      .setDisabled(!session.parsed?.steps.length || busy === "animate")
  );
}

/**
 * Game, analyse and report always sit below the container, never inside it.
 * All three stay visible; the button for the view already on screen is
 * disabled, not removed. The board tabs add the autoplay toggle: four buttons
 * at most, under Discord's five.
 */
/** Board-level tools below navigation in static mode: jump to move & animate. */
function staticToolsRow(
  session: ChessSession,
  t: TFunction,
  busy?: BusyAction
) {
  const hasMoves = (session.parsed?.steps.length ?? 0) > 0;
  const animating = busy === "animate";
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`chess-action:${session.id}:jump`)
      .setLabel(`${ACTION_EMOJIS.jump} ${t("viewer.jump")}`)
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(!hasMoves),
    new ButtonBuilder()
      .setCustomId(`chess-action:${session.id}:animate`)
      .setLabel(
        `${ACTION_EMOJIS.animate} ${t(animating ? "viewer.loading" : "viewer.animate")}`
      )
      .setStyle(ButtonStyle.Primary)
      .setDisabled(!hasMoves || animating)
  );
}

/** Balanced 3-button control bar when the board is in animated WebP mode. */
function animatedToolsRow(
  session: ChessSession,
  t: TFunction,
  busy?: BusyAction
) {
  const stopping = busy === "animate";
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`chess-action:${session.id}:animate`)
      .setLabel(
        `${ACTION_EMOJIS.stopAnimate} ${t(stopping ? "viewer.loading" : "viewer.static")}`
      )
      .setStyle(ButtonStyle.Primary)
      .setDisabled(stopping),
    new ButtonBuilder()
      .setCustomId(`chess-action:${session.id}:range`)
      .setLabel(`${ACTION_EMOJIS.range} ${t("viewer.range")}`)
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`chess-nav:${session.id}:flip`)
      .setLabel(`${ACTION_EMOJIS.flip} ${t("viewer.flip")}`)
      .setStyle(ButtonStyle.Secondary)
  );
}

function actionsRow(
  session: ChessSession,
  t: TFunction,
  current: ChessView,
  { playing = false, busy }: BoardOptions = {}
) {
  const analysable = session.parsed ? isAnalysable(session.parsed) : true;
  const analysisRunning = busy === "analyse" || busy === "report";
  const actions: { id: ChessView; emoji: string; label: string }[] = [
    { id: "board", emoji: ACTION_EMOJIS.board, label: t("viewer.game") },
    { id: "analyse", emoji: ACTION_EMOJIS.analyse, label: t("viewer.analyse") },
    { id: "report", emoji: ACTION_EMOJIS.report, label: t("viewer.report") },
  ];
  const buttons = actions.map((action) => {
    const loading = busy === action.id;
    return new ButtonBuilder()
      .setCustomId(`chess-action:${session.id}:${action.id}`)
      .setLabel(
        `${action.emoji} ${loading ? t("viewer.loading") : action.label}`
      )
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(
        action.id === current ||
          loading ||
          // Both read the engine's ratings, which a variant cannot have,
          // and neither can be clicked concurrently while Stockfish runs.
          (action.id !== "board" && (!analysable || analysisRunning))
      );
  });
  if (current !== "report" && !session.animated) {
    buttons.push(autoplayButton(session, t, playing, busy));
  }
  return new ActionRowBuilder<ButtonBuilder>().addComponents(buttons);
}

/** The report's own row: read the same game from the opponent's side. */
function otherSideRow(session: ChessSession, t: TFunction) {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`chess-action:${session.id}:opponent`)
      .setLabel(`${ACTION_EMOJIS.otherSide} ${t("report.otherSide")}`)
      .setStyle(ButtonStyle.Secondary)
  );
}

/** Says how many positions a sampled animation shows, empty when it shows all. */
function sampledNote(
  session: ChessSession,
  total: number,
  t: TFunction
): string {
  if (total === 0) return "";
  const { plies, positions } = animationPlies(total, session.range);
  return plies.length < positions
    ? ` · ${t("viewer.sampled", { frames: String(plies.length), positions: String(positions) })}`
    : "";
}

function subtitle(session: ChessSession, t: TFunction): string {
  const headers = session.parsed?.headers;
  const timeControl = headers?.get("TimeControl") ?? "";
  const total = session.parsed?.steps.length ?? 0;
  const base = {
    speed: t(`speed.${speedOf(timeControl)}`),
    clock: formatTimeControl(timeControl, t),
  };
  if (session.animated) {
    const formatted = formatPlyRange(
      session.range,
      total,
      session.parsed?.positions[0],
      session.locale
    );
    const line = formatted
      ? t("viewer.subtitleAnimatedRange", { ...base, range: formatted })
      : t("viewer.subtitleAnimated", { ...base, total: String(total) });
    return `${line}${sampledNote(session, total, t)}`;
  }
  return t("viewer.subtitle", {
    ...base,
    ply: String(session.ply),
    total: String(total),
  });
}

function boardName(session: ChessSession): string {
  return `board-${session.id}.${session.animated ? "webp" : "png"}`;
}

/** The board's game summary keeps its names even without PGN tags. */
function playerName(session: ChessSession, side: ChessSide): string {
  const game = session.games[0];
  const name = side === "white" ? game?.white : game?.black;
  return (
    name?.trim() ||
    session.parsed?.headers.get(side === "white" ? "White" : "Black")?.trim() ||
    "?"
  );
}

async function renderSessionBoard(
  session: ChessSession,
  withRatings: boolean,
  animate: AnimationRenderer
) {
  if (!session.parsed) throw new Error("No parsed game in this session");
  if (session.animated) {
    return animate(
      session.parsed,
      session.range,
      session.flipped,
      withRatings ? session.analysis?.ratings : undefined
    );
  }
  return renderBoard(
    session.parsed,
    session.ply,
    session.flipped,
    session.ply > 0 ? session.analysis?.ratings[session.ply - 1] : undefined
  );
}

function animatedAnalysisReadout(
  session: ChessSession,
  t: TFunction,
  analysis: GameAnalysis
): string {
  return [
    `## ${t("analyse.title")}`,
    t("analyse.animatedSummary", {
      white: playerLabel(playerName(session, "white")),
      whiteAccuracy: accuracy(analysis.accuracies.white),
      black: playerLabel(playerName(session, "black")),
      blackAccuracy: accuracy(analysis.accuracies.black),
    }),
  ].join("\n");
}

function analysisReadout(
  session: ChessSession,
  t: TFunction,
  analysis: GameAnalysis,
  emojis: RatingEmojis
): string {
  const evaluation: Evaluation = analysis.evaluations[session.ply] ?? {
    type: "cp",
    value: 0,
  };
  const position = session.parsed?.positions[session.ply];
  // Stockfish reports `mate 0` for the final position, which getWinPercent
  // reads as a White loss whatever the actual result. Recover the winner from
  // the side to move: that is the checkmated side.
  let checkmateWinner: ChessSide | undefined;
  if (evaluation.type === "mate" && evaluation.value === 0 && position) {
    checkmateWinner = position.turn === "white" ? "black" : "white";
  }
  const displayed: Evaluation = checkmateWinner
    ? { type: "mate", value: checkmateWinner === "white" ? 1 : -1 }
    : evaluation;
  const rating =
    session.ply > 0 ? analysis.ratings[session.ply - 1] : undefined;
  const san =
    session.ply > 0 ? session.parsed?.steps[session.ply - 1]?.san : undefined;
  let move = t("analyse.start");
  if (san) {
    let prefix = "";
    if (rating) prefix = `${emojis[rating]} `;
    move = `${prefix}${escapeMarkdown(san)}`;
  }
  return [
    `## ${t("analyse.title")}`,
    move,
    t("analyse.evaluation", {
      value: evaluationLabel(displayed, t, checkmateWinner),
    }),
    advantageGauge(displayed),
  ].join("\n");
}

/** Both board tabs share the same frame, subtitle, image and navigation. */
function boardContainer(
  session: ChessSession,
  t: TFunction,
  name: string,
  emojis: RatingEmojis,
  analysis?: GameAnalysis,
  busy?: BusyAction
): ContainerBuilder {
  const white = playerName(session, "white");
  const black = playerName(session, "black");
  const container = boardFrame(
    t("viewer.title", {
      white: playerLabel(white),
      black: playerLabel(black),
    }),
    subtitle(session, t),
    name
  );

  if (analysis) {
    container.addSeparatorComponents((separator) => separator.setDivider(true));
    container.addTextDisplayComponents((text) =>
      text.setContent(
        session.animated
          ? animatedAnalysisReadout(session, t, analysis)
          : analysisReadout(session, t, analysis, emojis)
      )
    );
  }

  if (session.animated) {
    return container.addActionRowComponents(animatedToolsRow(session, t, busy));
  }

  return container
    .addActionRowComponents(boardRow(session))
    .addActionRowComponents(staticToolsRow(session, t, busy));
}

/** The board, with the evaluation of every ply when `analysis` is given. */
async function boardView(
  session: ChessSession,
  t: TFunction,
  emojis: RatingEmojis,
  ephemeral: boolean,
  options: BoardOptions,
  animate: AnimationRenderer,
  analysis?: GameAnalysis
): Promise<ChessMessage> {
  // Snapshot before awaiting the render: a concurrent click mutating the live
  // session (e.g. toggling `animated`) must never mix an animated image with
  // static buttons or vice versa.
  const snapshot: ChessSession = { ...session };
  const name = boardName(snapshot);
  const image = await renderSessionBoard(snapshot, Boolean(analysis), animate);
  // The container ends with the board; the view switchers sit below it.
  return {
    components: [
      boardContainer(snapshot, t, name, emojis, analysis, options.busy),
      actionsRow(snapshot, t, analysis ? "analyse" : "board", options),
    ],
    files: [new AttachmentBuilder(image, { name })],
    flags: flagsFor(ephemeral),
    allowedMentions: NO_MENTIONS,
  };
}

export function reportMessage(
  session: ChessSession,
  t: TFunction,
  emojis: RatingEmojis,
  ephemeral = true
): ChessMessage {
  const analysis = session.analysis;
  if (!analysis) throw new Error("No analysis in this session");
  const side = session.side;
  const player = playerLabel(playerName(session, side));
  const counts = analysis.counts[side];
  const lines = counts.length
    ? counts.map((count) => {
        const label = t(`rating.${count.rating}`);
        return `${emojis[count.rating]} ${label} · ${count.count}`;
      })
    : [t("report.empty")];

  const container = new ContainerBuilder()
    .setAccentColor(ACCENT)
    .addTextDisplayComponents((text) =>
      text.setContent(
        [
          `## ${t("report.title", {
            player,
            side: t(`report.side.${side}`),
          })}`,
          t("report.accuracy", {
            value: accuracy(analysis.accuracies[side]),
          }),
        ].join("\n")
      )
    )
    .addSeparatorComponents((separator) => separator.setDivider(true))
    .addTextDisplayComponents((text) => text.setContent(lines.join("\n")))
    .addActionRowComponents(otherSideRow(session, t));

  // The other-side switch belongs to the report; only the view switchers sit
  // below its container.
  return {
    components: [container, actionsRow(session, t, "report")],
    flags: flagsFor(ephemeral),
    allowedMentions: NO_MENTIONS,
  };
}

/**
 * Renders the tab stored on the session. The analysis tab keeps the board and
 * adds the evaluation of every ply. `animate` draws an animated board: the
 * views service hands the queued one, so no encoding skips the queue.
 */
export async function chessView(
  session: ChessSession,
  t: TFunction,
  emojis: RatingEmojis,
  ephemeral: boolean,
  options: BoardOptions,
  animate: AnimationRenderer
): Promise<ChessMessage> {
  if (session.view === "report")
    return reportMessage(session, t, emojis, ephemeral);
  if (session.view === "board")
    return boardView(session, t, emojis, ephemeral, options, animate);
  const analysis = session.analysis;
  if (!analysis) throw new Error("No analysis in this session");
  return boardView(session, t, emojis, ephemeral, options, animate, analysis);
}

export function analysingMessage(t: TFunction): ChessMessage {
  return textMessage(t("viewer.analysing"));
}

export function preparingMessage(t: TFunction): ChessMessage {
  return textMessage(t("viewer.preparing"));
}

export function errorMessage(
  t: TFunction,
  key: string,
  options?: Record<string, unknown>
): ChessMessage {
  return textMessage(t(key, options), ERROR_COLOR);
}

/** Ephemeral container showing linked Lichess / Chess.com accounts. */
export function accountMessage(
  accounts: LinkedAccounts,
  t: TFunction
): ChessMessage {
  const container = new ContainerBuilder()
    .setAccentColor(ACCENT)
    .addTextDisplayComponents((text) =>
      text.setContent(`## ${t("account.title")}\n-# ${t("account.subtitle")}`)
    );

  (Object.keys(SITE_NAMES) as ChessSite[]).forEach((id) => {
    const label = SITE_NAMES[id];
    const linked = accounts[id];
    const statusLine = linked
      ? t("account.linked", { username: playerLabel(linked) })
      : t("account.notLinked");
    const button = linked
      ? new ButtonBuilder()
          .setCustomId(`chess-account:unlink:${id}`)
          .setLabel(t("account.unlink"))
          .setStyle(ButtonStyle.Danger)
      : new ButtonBuilder()
          .setCustomId(`chess-account:link:${id}`)
          .setLabel(t("account.link"))
          .setStyle(ButtonStyle.Primary);

    container
      .addSeparatorComponents((separator) => separator.setDivider(true))
      .addSectionComponents((section) =>
        section
          .addTextDisplayComponents((text) =>
            text.setContent(`**${label}**\n-# ${statusLine}`)
          )
          .setButtonAccessory(button)
      );
  });

  return {
    components: [container],
    flags: EPHEMERAL_FLAGS,
    allowedMentions: NO_MENTIONS,
  };
}
