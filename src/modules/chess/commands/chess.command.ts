import {
  InteractionContextType,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  SlashCommandBuilder,
  SlashCommandSubcommandBuilder,
  type SlashCommandSubcommandGroupBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ChatInputCommandInteraction,
} from "discord.js";
import { declareCommand } from "#lib/command.js";
import type { ConfigProvider } from "#lib/config.js";
import type { TFunction } from "#lib/i18n.js";
import { loggerMaker } from "#lib/logger.js";
import { replyEphemeral } from "#lib/reply.js";
import { startListFlow } from "../flows.js";
import {
  fetchChesscomGames,
  fetchGameFromUrl,
  fetchLichessGames,
} from "../games/fetch.js";
import { gameFromUrl, gameFromUsername } from "../live/sources.js";
import {
  reserveWatch,
  startWatchFlow,
  WatchNotSavedError,
} from "../live/watch.js";
import store from "../services/session.service.js";
import { RateLimitedError } from "../services/site-requests.service.js";
import type { ChessMode, ChessSide, GameSummary } from "../types.js";
import { editable, errorMessage } from "../views.js";

const logger = loggerMaker("chess");

export const PGN_MODAL_ID = "chess-pgn";
export const PGN_FIELD_IDS = ["pgn1", "pgn2", "pgn3", "pgn4", "pgn5"] as const;

const MODES: Record<ChessMode, { en: string; fr: string }> = {
  view: {
    en: "Watch the game on an image board",
    fr: "Regarder la partie sur un échiquier",
  },
  report: {
    en: "Get a classification report",
    fr: "Obtenir un rapport de classification",
  },
  analyse: {
    en: "Analyse the game move by move",
    fr: "Analyser la partie coup par coup",
  },
};
const MODE_VALUES = ["view", "report", "analyse"] as const;

const SOURCES = {
  lichess: { en: "A Lichess account", fr: "Un compte Lichess" },
  chesscom: { en: "A Chess.com account", fr: "Un compte Chess.com" },
  url: { en: "A game URL", fr: "Une URL de partie" },
  pgn: { en: "Paste a PGN", fr: "Coller un PGN" },
} as const;

function addModeOption(command: SlashCommandSubcommandBuilder) {
  command.addStringOption((option) =>
    option
      .setName("mode")
      .setDescription("What to do with the game")
      .setDescriptionLocalizations({ fr: "Action à appliquer à la partie" })
      .setRequired(false)
      .addChoices(
        ...MODE_VALUES.map((value) => ({
          name: MODES[value].en,
          name_localizations: { fr: MODES[value].fr },
          value,
        }))
      )
  );
}

function addSideOption(command: SlashCommandSubcommandBuilder) {
  command.addStringOption((option) =>
    option
      .setName("side")
      .setDescription("Side shown in the report")
      .setDescriptionLocalizations({ fr: "Camp affiché dans le rapport" })
      .setRequired(false)
      .addChoices(
        { name: "White", name_localizations: { fr: "Blancs" }, value: "white" },
        { name: "Black", name_localizations: { fr: "Noirs" }, value: "black" }
      )
  );
}

const SITE_NAMES = { lichess: "Lichess", chesscom: "Chess.com" } as const;

/** One way to name a game: a player of a site, or a game URL. */
function sourceSubcommand(
  name: "lichess" | "chesscom" | "url"
): SlashCommandSubcommandBuilder {
  const command = new SlashCommandSubcommandBuilder()
    .setName(name)
    .setDescription(SOURCES[name].en)
    .setDescriptionLocalizations({ fr: SOURCES[name].fr });
  if (name === "url") {
    return command.addStringOption((option) =>
      option
        .setName("url")
        .setDescription("Lichess or Chess.com game URL")
        .setDescriptionLocalizations({
          fr: "URL d'une partie Lichess ou Chess.com",
        })
        .setRequired(true)
    );
  }
  return command.addStringOption((option) =>
    option
      .setName("username")
      .setDescription(`${SITE_NAMES[name]} username`)
      .setDescriptionLocalizations({ fr: `Pseudo ${SITE_NAMES[name]}` })
      .setRequired(true)
  );
}

function sourceCommands(group: SlashCommandSubcommandGroupBuilder) {
  const lichess = sourceSubcommand("lichess");
  const chesscom = sourceSubcommand("chesscom");
  const url = sourceSubcommand("url");
  const pgn = new SlashCommandSubcommandBuilder()
    .setName("pgn")
    .setDescription(SOURCES.pgn.en)
    .setDescriptionLocalizations({ fr: SOURCES.pgn.fr });

  // The side is only needed for a report on an imported game. Discord cannot
  // make an option required conditionally, so the command checks it at runtime.
  for (const command of [lichess, chesscom, url, pgn]) addModeOption(command);
  for (const command of [url, pgn]) addSideOption(command);

  group.addSubcommand(lichess);
  group.addSubcommand(chesscom);
  group.addSubcommand(url);
  group.addSubcommand(pgn);
}

/** `/chess watch` is a separate command: a live game is not an analysis mode. */
function addWatchCommands(group: SlashCommandSubcommandGroupBuilder) {
  for (const name of ["lichess", "chesscom", "url"] as const) {
    group.addSubcommand(sourceSubcommand(name));
  }
}

const data = new SlashCommandBuilder()
  .setName("chess")
  .setDescription("Watch and analyse chess games")
  .setDescriptionLocalizations({
    fr: "Regarder et analyser des parties d'échecs",
  })
  .setContexts([InteractionContextType.Guild]);

data.addSubcommandGroup((group) => {
  group
    .setName("view")
    .setDescription("Watch, analyse or report chess games")
    .setDescriptionLocalizations({
      fr: "Regarder, analyser ou rapporter des parties d'échecs",
    });
  sourceCommands(group);
  return group;
});

data.addSubcommandGroup((group) => {
  group
    .setName("watch")
    .setDescription("Follow a game in progress")
    .setDescriptionLocalizations({
      fr: "Suivre une partie en cours",
    });
  addWatchCommands(group);
  return group;
});

function pgnModal(mode: ChessMode, side: ChessSide, t: TFunction) {
  const modal = new ModalBuilder()
    .setCustomId(`${PGN_MODAL_ID}:${mode}:${side}`)
    .setTitle(t("pgn.title"));

  PGN_FIELD_IDS.forEach((id, index) => {
    modal.addLabelComponents(
      new LabelBuilder({
        label: t("pgn.field", { index: String(index + 1) }),
      }).setTextInputComponent(
        new TextInputBuilder()
          .setCustomId(id)
          .setStyle(TextInputStyle.Paragraph)
          .setPlaceholder(t("pgn.placeholder"))
          .setMaxLength(4000)
          .setRequired(index === 0)
      )
    );
  });
  return modal;
}

/** A busy site is not a wrong URL or an unknown player. */
function fetchErrorKey(error: unknown, subcommand: string): string {
  if (error instanceof RateLimitedError) return "error.rateLimited";
  if (error instanceof WatchNotSavedError) return "live.notSaved";
  return subcommand === "url" ? "error.url" : "error.user";
}

async function fetchGames(
  subcommand: string,
  interaction: ChatInputCommandInteraction
): Promise<{ games: GameSummary[]; requestedPlayer?: string }> {
  if (subcommand === "lichess" || subcommand === "chesscom") {
    const requestedPlayer = interaction.options.getString("username", true);
    const games =
      subcommand === "lichess"
        ? await fetchLichessGames(requestedPlayer)
        : await fetchChesscomGames(requestedPlayer);
    return { games, requestedPlayer };
  }
  return {
    games: [await fetchGameFromUrl(interaction.options.getString("url", true))],
  };
}

async function startWatch(
  interaction: ChatInputCommandInteraction,
  config: ConfigProvider<{}>
): Promise<void> {
  const subcommand = interaction.options.getSubcommand(true);
  // A pasted PGN has no live feed to follow.
  if (!["lichess", "chesscom", "url"].includes(subcommand)) {
    await replyEphemeral(interaction, config.t("error.invalid"));
    return;
  }
  const guildId = interaction.guildId;
  if (!guildId) {
    await replyEphemeral(interaction, config.t("error.invalid"));
    return;
  }

  // Read before a place is held: a throw here must not keep it held.
  const requestedPlayer =
    subcommand === "url"
      ? undefined
      : interaction.options.getString("username", true);
  const url =
    subcommand === "url" ? interaction.options.getString("url", true) : "";

  const start = await reserveWatch(interaction, config.t);
  if ("refusal" in start) {
    await replyEphemeral(interaction, start.refusal);
    return;
  }

  try {
    // The command's own response is the public watch: its buttons are the
    // ones that open a private copy. A failed defer is thrown as is: there is
    // no reply yet to put an error in.
    await interaction.deferReply();
    await followWatch(interaction, config, {
      guildId,
      subcommand,
      requestedPlayer,
      url,
    });
  } finally {
    start.release();
  }
}

async function followWatch(
  interaction: ChatInputCommandInteraction,
  config: ConfigProvider<{}>,
  {
    guildId,
    subcommand,
    requestedPlayer,
    url,
  }: {
    guildId: string;
    subcommand: string;
    requestedPlayer: string | undefined;
    url: string;
  }
): Promise<void> {
  try {
    const snapshot = requestedPlayer
      ? await gameFromUsername(
          subcommand as "lichess" | "chesscom",
          requestedPlayer
        )
      : await gameFromUrl(url);
    if (!snapshot) {
      await interaction.editReply(
        editable(errorMessage(config.t, "live.noGame"))
      );
      return;
    }

    await startWatchFlow(snapshot, {
      guildId,
      channelId: interaction.channelId,
      ownerId: interaction.user.id,
      requestedPlayer,
      t: config.t,
      send: (message) => interaction.editReply(message),
    });
  } catch (error) {
    logger.error({ err: error }, "Chess live watch failed");
    await interaction.editReply(
      editable(errorMessage(config.t, fetchErrorKey(error, subcommand)))
    );
  }
}

export default declareCommand<{}>({
  data,
  async execute(interaction, config) {
    const group = interaction.options.getSubcommandGroup(false);
    if (group === "watch") {
      await startWatch(interaction, config);
      return;
    }
    const rawMode = interaction.options.getString("mode") ?? "view";
    if (
      group !== "view" ||
      !(MODE_VALUES as readonly string[]).includes(rawMode)
    ) {
      await replyEphemeral(interaction, config.t("error.invalid"));
      return;
    }
    const mode = rawMode as ChessMode;
    const subcommand = interaction.options.getSubcommand(true);
    const imported = subcommand === "url" || subcommand === "pgn";
    const rawSide = interaction.options.getString("side");
    if (mode === "report" && imported && !rawSide) {
      await replyEphemeral(interaction, config.t("error.side"));
      return;
    }
    const side: ChessSide =
      rawSide === "white" || rawSide === "black" ? rawSide : "white";

    if (subcommand === "pgn") {
      await interaction.showModal(pgnModal(mode, side, config.t));
      return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      const { games, requestedPlayer } = await fetchGames(
        subcommand,
        interaction
      );
      if (games.length === 0) {
        await interaction.editReply(
          editable(errorMessage(config.t, "error.noGames"))
        );
        return;
      }
      const session = store.create(
        interaction.user.id,
        mode,
        side,
        games,
        requestedPlayer
      );
      await startListFlow(interaction, session, config);
    } catch (error) {
      logger.error({ err: error }, "Chess game fetch failed");
      await interaction.editReply(
        editable(errorMessage(config.t, fetchErrorKey(error, subcommand)))
      );
    }
  },
});
