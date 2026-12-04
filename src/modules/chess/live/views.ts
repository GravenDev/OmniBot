import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  userMention,
} from "discord.js";
import { NO_MENTIONS } from "#lib/discord/mentions.js";
import { loggerMaker } from "#lib/runtime/logger.js";
import type { TFunction } from "#lib/text/i18n.js";
import { renderBoard } from "#modules/chess/rendering/board.js";
import { ACCENT } from "#modules/chess/rendering/theme.js";
import { formatTimeControl, speedOf } from "#modules/chess/speed.js";
import type { GameResult } from "#modules/chess/types.js";
import {
  boardFrame,
  flagsFor,
  navigationRow,
  playerLabel,
  type ChessMessage,
  type MoveAction,
} from "#modules/chess/views.js";
import { gameFromUci, moveNotation } from "./moves.js";
import type { LiveGame } from "./types.js";

const logger = loggerMaker("chess");

const RESULT_ACCENTS: Record<GameResult, number> = {
  white: 0xeeeeee,
  black: 0x111111,
  draw: 0xffa500,
  unknown: ACCENT,
};
const RESULT_ICONS: Record<GameResult, string> = {
  white: "🏆",
  black: "🏆",
  draw: "🤝",
  unknown: "❔",
};

export function liveNavId(
  game: LiveGame,
  action: MoveAction,
  ply: number,
  ephemeral: boolean
): string {
  return `chess-live:${game.id}:${action}:${ephemeral ? "e" : "m"}:${ply}`;
}

function navRow(
  game: LiveGame,
  ply: number,
  total: number,
  ephemeral: boolean
) {
  return navigationRow(
    // A live board cannot be flipped: it has no "flip" action.
    (action) => liveNavId(game, action as MoveAction, ply, ephemeral),
    ply,
    total,
    false
  );
}

export function liveStopId(game: LiveGame): string {
  return `chess-live-stop:${game.id}`;
}

function liveOpenId(game: LiveGame): string {
  const kind = game.url.includes("/daily/") ? "daily" : "live";
  return `chess-live-open:${game.source}:${kind}:${game.gameId}:${game.flipped ? "1" : "0"}`;
}

/**
 * The site link stays available on the public watch and on private copies;
 * a watch still running offers to stop it, and a finished game offers to open
 * it in the full interactive viewer (navigation, analysis, report, animation).
 */
function siteRow(game: LiveGame, t: TFunction, stoppable: boolean) {
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setLabel(t("live.site"))
      .setStyle(ButtonStyle.Link)
      .setURL(game.url)
  );
  if (stoppable) {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(liveStopId(game))
        .setLabel(t("live.stop"))
        .setStyle(ButtonStyle.Danger)
    );
  } else if (game.finished) {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(liveOpenId(game))
        .setLabel(`♟️ ${t("live.openViewer")}`)
        .setStyle(ButtonStyle.Primary)
    );
  }
  return row;
}

/**
 * The public message follows the game: the watcher edits it when a move is
 * played. A member navigating from it gets an ephemeral snapshot, whose own
 * buttons only browse that copy: it is never updated by the watcher.
 */
export async function liveMessage(
  game: LiveGame,
  t: TFunction,
  ply: number,
  ephemeral = true,
  /** True when the watch stopped by itself; who stopped it, from the button. */
  stopped: boolean | { stoppedBy: string } = false
): Promise<ChessMessage> {
  const headers = game.startFen
    ? new Map([["FEN", game.startFen]])
    : new Map<string, string>();
  const replayed = gameFromUci(game.moves, headers);
  if (!replayed) {
    logger.warn(`Chess live moves do not replay | gameId = ${game.id}`);
  }
  const parsed = replayed ?? {
    headers: new Map<string, string>(),
    positions: [],
    steps: [],
    variant: "chess" as const,
    result: "unknown" as const,
  };
  const name = `live-${game.id}.png`;
  const image = await renderBoard(parsed, ply, game.flipped);
  const count = parsed.steps.length;
  const current = Math.min(Math.max(ply, 0), count);
  const moves = moveNotation(
    parsed.steps,
    current,
    undefined,
    parsed.positions[0]
  );

  const container = boardFrame(
    t("viewer.title", {
      white: playerLabel(game.white),
      black: playerLabel(game.black),
    }),
    t("viewer.subtitle", {
      speed: t(`speed.${speedOf(game.timeControl)}`),
      clock: formatTimeControl(game.timeControl, t),
      ply: String(current),
      total: String(count),
    }),
    name
  );
  if (moves) {
    container
      .addSeparatorComponents((separator) => separator.setDivider(true))
      .addTextDisplayComponents((text) => text.setContent(moves));
  }

  // A finished or stopped watch is gone from the database: its buttons would
  // only answer that the session expired.
  const over = game.finished || stopped;
  const components: ChessMessage["components"] = [
    over
      ? container
      : container.addActionRowComponents(
          navRow(game, current, count, ephemeral)
        ),
  ];
  if (!ephemeral) {
    // Only the public watch follows the game. A private copy is a snapshot the
    // member browses, so it carries no live status to go stale.
    let status = `**${t("live.started")}**`;
    if (typeof stopped === "object") {
      // A mention names the member; NO_MENTIONS keeps it from pinging them.
      const user = userMention(stopped.stoppedBy);
      status = `## ${t("live.stoppedBy", { user })}`;
    } else if (stopped) {
      status = `## ${t("live.stopped")}`;
    } else if (game.finished) {
      const result = t(`live.result.${game.result}`);
      status = [
        `## ${t("live.finished")}`,
        `**${RESULT_ICONS[game.result]} ${result}**`,
      ].join("\n");
    }
    components.push(
      new ContainerBuilder()
        .setAccentColor(game.finished ? RESULT_ACCENTS[game.result] : ACCENT)
        .addTextDisplayComponents((text) => text.setContent(status))
    );
  }
  components.push(siteRow(game, t, !ephemeral && !over));

  return {
    components,
    files: [new AttachmentBuilder(image, { name })],
    flags: flagsFor(ephemeral),
    allowedMentions: NO_MENTIONS,
  };
}
