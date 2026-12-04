import {
  InteractionContextType,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  SlashCommandBuilder,
  SlashCommandSubcommandBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ChatInputCommandInteraction,
} from "discord.js";
import { NO_MENTIONS_REPLY } from "#lib/discord/mentions.js";
import { replyEphemeral } from "#lib/discord/reply.js";
import { declareCommand } from "#lib/module/command.js";
import type { ConfigProvider } from "#lib/module/config.js";
import { loggerMaker } from "#lib/runtime/logger.js";
import type { TFunction } from "#lib/text/i18n.js";
import { parseGame } from "#modules/chess/games/pgn.js";
import { openBoard } from "#modules/chess/interactions/common.js";
import type { LiveSnapshot } from "#modules/chess/live/types.js";
import accountStore from "#modules/chess/services/account.service.js";
import store from "#modules/chess/services/session.service.js";
import sites from "#modules/chess/services/sites.service.js";
import views from "#modules/chess/services/views.service.js";
import watches, {
  fetchErrorKey,
} from "#modules/chess/services/watches.service.js";
import type { ChessSite } from "#modules/chess/types.js";
import type {
  ChessMode,
  ChessSide,
  GameSummary,
} from "#modules/chess/types.js";
import {
  accountMessage,
  editable,
  errorMessage,
  unavailableNotice,
  withNotice,
  listMessage,
} from "#modules/chess/views.js";

const MAX_LISTED_GAMES = 50;

const logger = loggerMaker("chess");

export const PGN_MODAL_ID = "chess-pgn";
export const PGN_FIELD_IDS = ["pgn1", "pgn2", "pgn3", "pgn4", "pgn5"] as const;

function addPlatformOption(command: SlashCommandSubcommandBuilder) {
  return command.addStringOption((option) =>
    option
      .setName("platform")
      .setNameLocalizations({ fr: "plateforme" })
      .setDescription("Chess platform (Lichess or Chess.com)")
      .setDescriptionLocalizations({
        fr: "Plateforme d'échecs (Lichess ou Chess.com)",
      })
      .setRequired(false)
      .addChoices(
        { name: "Lichess", value: "lichess" },
        { name: "Chess.com", value: "chesscom" }
      )
  );
}

function addPlayerOptions(command: SlashCommandSubcommandBuilder) {
  addPlatformOption(command);
  command.addStringOption((option) =>
    option
      .setName("username")
      .setNameLocalizations({ fr: "pseudo" })
      .setDescription("Lichess or Chess.com username")
      .setDescriptionLocalizations({ fr: "Pseudo Lichess ou Chess.com" })
      .setRequired(false)
  );
  command.addUserOption((option) =>
    option
      .setName("member")
      .setNameLocalizations({ fr: "membre" })
      .setDescription("Discord member whose linked account to use")
      .setDescriptionLocalizations({
        fr: "Membre Discord dont utiliser le compte lié",
      })
      .setRequired(false)
  );
  return command;
}

const data = new SlashCommandBuilder()
  .setName("chess")
  .setDescription("Watch, replay and analyse chess games")
  .setDescriptionLocalizations({
    fr: "Regarder, rejouer et analyser des parties d'échecs",
  })
  .setContexts([InteractionContextType.Guild]);

data.addSubcommand((sub) => {
  sub
    .setName("games")
    .setNameLocalizations({ fr: "parties" })
    .setDescription("List recent games of a player")
    .setDescriptionLocalizations({
      fr: "Lister les parties récentes d'un joueur",
    });
  return addPlayerOptions(sub);
});

data.addSubcommand((sub) =>
  sub
    .setName("game")
    .setNameLocalizations({ fr: "partie" })
    .setDescription("Open a game from a URL or paste a PGN")
    .setDescriptionLocalizations({
      fr: "Ouvrir une partie depuis une URL ou coller un PGN",
    })
    .addStringOption((option) =>
      option
        .setName("url")
        .setDescription("Lichess or Chess.com game URL (omit to paste a PGN)")
        .setDescriptionLocalizations({
          fr: "URL d'une partie Lichess ou Chess.com (vide pour coller un PGN)",
        })
        .setRequired(false)
    )
);

data.addSubcommand((sub) => {
  sub
    .setName("watch")
    .setNameLocalizations({ fr: "suivre" })
    .setDescription("Follow a game in progress")
    .setDescriptionLocalizations({ fr: "Suivre une partie en cours" })
    .addStringOption((option) =>
      option
        .setName("url")
        .setDescription("Lichess or Chess.com live game URL")
        .setDescriptionLocalizations({
          fr: "URL d'une partie Lichess ou Chess.com en cours",
        })
        .setRequired(false)
    );
  return addPlayerOptions(sub);
});

data.addSubcommand((sub) =>
  sub
    .setName("account")
    .setNameLocalizations({ fr: "compte" })
    .setDescription("Link or unlink your Lichess and Chess.com accounts")
    .setDescriptionLocalizations({
      fr: "Lier ou délier tes comptes Lichess et Chess.com",
    })
);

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

interface ResolvedTarget {
  platform: ChessSite;
  username: string;
}

type TargetLookup =
  | { targets: ResolvedTarget[] }
  | { errorKey: string; errorOptions?: Record<string, string> };

async function resolvePlayerTargets(
  interaction: ChatInputCommandInteraction
): Promise<TargetLookup> {
  const platform = interaction.options.getString(
    "platform"
  ) as ChessSite | null;
  const username = interaction.options.getString("username")?.trim() || null;
  const member = interaction.options.getUser("member");

  if (username) {
    if (!platform) return { errorKey: "error.platformRequired" };
    return { targets: [{ platform, username }] };
  }

  const targetUser = member ?? interaction.user;
  const isSelf = targetUser.id === interaction.user.id;
  const accounts = await accountStore.getForUser(targetUser.id);

  if (platform) {
    const linked = accounts[platform];
    if (!linked) {
      return isSelf
        ? { errorKey: "error.noLinkedAccount" }
        : {
            errorKey: "error.memberNoLinkedAccount",
            errorOptions: { user: `<@${targetUser.id}>` },
          };
    }
    return { targets: [{ platform, username: linked }] };
  }

  const targets: ResolvedTarget[] = [];
  if (accounts.lichess) {
    targets.push({ platform: "lichess", username: accounts.lichess });
  }
  if (accounts.chesscom) {
    targets.push({ platform: "chesscom", username: accounts.chesscom });
  }
  if (targets.length === 0) {
    return isSelf
      ? { errorKey: "error.noLinkedAccount" }
      : {
          errorKey: "error.memberNoLinkedAccount",
          errorOptions: { user: `<@${targetUser.id}>` },
        };
  }
  return { targets };
}

function compareGames(a: GameSummary, b: GameSummary): number {
  if (Boolean(a.ongoing) !== Boolean(b.ongoing)) {
    return a.ongoing ? -1 : 1;
  }
  return (b.playedAt?.getTime() ?? 0) - (a.playedAt?.getTime() ?? 0);
}

async function handleGames(
  interaction: ChatInputCommandInteraction,
  config: ConfigProvider<{}>
): Promise<void> {
  const resolved = await resolvePlayerTargets(interaction);
  if ("errorKey" in resolved) {
    await replyEphemeral(
      interaction,
      config.t(resolved.errorKey, resolved.errorOptions),
      NO_MENTIONS_REPLY
    );
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    const results = await Promise.allSettled(
      resolved.targets.map((target) =>
        sites.siteOf(target.platform).listGames(target.username)
      )
    );
    const games: GameSummary[] = [];
    const unavailableSites: ChessSite[] = [];
    let firstError: unknown;
    results.forEach((result, index) => {
      if (result.status === "fulfilled") {
        games.push(...result.value);
        return;
      }
      unavailableSites.push(resolved.targets[index]!.platform);
      firstError ??= result.reason;
    });
    if (unavailableSites.length === resolved.targets.length) {
      throw firstError;
    }
    if (games.length === 0) {
      const empty = errorMessage(config.t, "error.noGames");
      await interaction.editReply(
        editable(
          unavailableSites.length > 0
            ? withNotice(empty, unavailableNotice(unavailableSites, config.t))
            : empty
        )
      );
      return;
    }

    games.sort(compareGames);
    const listedGames = games.slice(0, MAX_LISTED_GAMES);
    const requestedPlayer =
      resolved.targets.length === 1 ? resolved.targets[0]!.username : undefined;
    const session = store.create(
      interaction.user.id,
      "view",
      "white",
      listedGames,
      {
        requestedPlayer,
        ...(resolved.targets.length > 1 && {
          requestedPlayers: Object.fromEntries(
            resolved.targets.map((target) => [target.platform, target.username])
          ),
        }),
        ...(unavailableSites.length > 0 && { unavailableSites }),
      }
    );
    await interaction.editReply(
      editable(listMessage(session, config.t, config.locale))
    );
  } catch (error) {
    logger.error({ err: error }, "Chess game fetch failed");
    const source = resolved.targets[0]?.platform ?? "lichess";
    await interaction.editReply(
      editable(errorMessage(config.t, fetchErrorKey(error, source)))
    );
  }
}

async function handleGame(
  interaction: ChatInputCommandInteraction,
  config: ConfigProvider<{}>
): Promise<void> {
  const url = interaction.options.getString("url")?.trim();
  if (!url) {
    await interaction.showModal(pgnModal("view", "white", config.t));
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    const game = await sites.fetchGameFromUrl(url);
    const parsed = parseGame(game.pgn);
    if (!parsed) {
      await interaction.editReply(
        editable(errorMessage(config.t, "error.pgn"))
      );
      return;
    }
    const session = openBoard(
      { ownerId: interaction.user.id, mode: "view", side: "white" },
      game,
      parsed
    );
    const board = await views.chessView(session, config.t, false);
    await interaction.deleteReply().catch(() => undefined);
    await interaction.followUp(board);
  } catch (error) {
    logger.error({ err: error }, "Chess game URL open failed");
    await interaction.editReply(
      editable(errorMessage(config.t, fetchErrorKey(error, "url")))
    );
  }
}

async function findLiveSnapshot(
  url: string | null,
  targets: ResolvedTarget[]
): Promise<{ snapshot: LiveSnapshot | null; requestedPlayer?: string }> {
  if (url) {
    return { snapshot: await sites.gameFromUrl(url) };
  }
  const results = await Promise.allSettled(
    targets.map(async (target) => ({
      snapshot: await sites
        .siteOf(target.platform)
        .currentGame(target.username),
      requestedPlayer: target.username,
    }))
  );
  let firstError: unknown;
  for (const result of results) {
    if (result.status === "fulfilled") {
      if (result.value.snapshot) return result.value;
    } else if (firstError === undefined) {
      firstError = result.reason;
    }
  }
  if (firstError !== undefined) throw firstError;
  return { snapshot: null };
}

async function handleWatch(
  interaction: ChatInputCommandInteraction,
  config: ConfigProvider<{}>
): Promise<void> {
  const guildId = interaction.guildId;
  if (!guildId) {
    await replyEphemeral(interaction, config.t("error.invalid"));
    return;
  }

  const url = interaction.options.getString("url")?.trim() || null;
  let targets: ResolvedTarget[] = [];
  if (!url) {
    const resolved = await resolvePlayerTargets(interaction);
    if ("errorKey" in resolved) {
      await replyEphemeral(
        interaction,
        config.t(resolved.errorKey, resolved.errorOptions),
        NO_MENTIONS_REPLY
      );
      return;
    }
    targets = resolved.targets;
  }

  const start = await watches.reserve(interaction, config.t);
  if ("refusal" in start) {
    await replyEphemeral(interaction, start.refusal);
    return;
  }

  try {
    await interaction.deferReply();
    try {
      const { snapshot, requestedPlayer } = await findLiveSnapshot(
        url,
        targets
      );
      if (!snapshot) {
        await interaction.editReply(
          editable(errorMessage(config.t, "live.noGame"))
        );
        return;
      }

      await watches.start(snapshot, {
        guildId,
        channelId: interaction.channelId,
        ownerId: interaction.user.id,
        requestedPlayer,
        t: config.t,
        send: (message) => interaction.editReply(message),
      });
    } catch (error) {
      logger.error({ err: error }, "Chess live watch failed");
      const source = url ? "url" : (targets[0]?.platform ?? "lichess");
      await interaction.editReply(
        editable(errorMessage(config.t, fetchErrorKey(error, source)))
      );
    }
  } finally {
    start.release();
  }
}

async function handleAccount(
  interaction: ChatInputCommandInteraction,
  config: ConfigProvider<{}>
): Promise<void> {
  const accounts = await accountStore.getForUser(interaction.user.id);
  await interaction.reply(accountMessage(accounts, config.t));
}

export default declareCommand<{}>({
  data,
  async execute(interaction, config) {
    const subcommand = interaction.options.getSubcommand(true);
    if (subcommand === "games") {
      await handleGames(interaction, config);
      return;
    }
    if (subcommand === "game") {
      await handleGame(interaction, config);
      return;
    }
    if (subcommand === "watch") {
      await handleWatch(interaction, config);
      return;
    }
    if (subcommand === "account") {
      await handleAccount(interaction, config);
      return;
    }
    await replyEphemeral(interaction, config.t("error.invalid"));
  },
});
