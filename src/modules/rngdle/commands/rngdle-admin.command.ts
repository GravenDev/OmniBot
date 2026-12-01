import {
  EmbedBuilder,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  time,
  TimestampStyles,
  type ChatInputCommandInteraction,
} from "discord.js";
import { Colors } from "#lib/discord/colors.js";
import { NO_MENTIONS } from "#lib/discord/mentions.js";
import { declareCommand } from "#lib/module/command.js";
import type { ConfigProvider } from "#lib/module/config.js";
import { loggerMaker } from "#lib/runtime/logger.js";
import type { RngdleConfigSchema } from "#modules/rngdle/rngdle.config.js";
import linking from "#modules/rngdle/services/linking.service.js";
import store from "#modules/rngdle/services/store.service.js";
import sync, {
  FullSyncCooldownError,
} from "#modules/rngdle/services/sync.service.js";

const USERNAME_MAX_LENGTH = 64;

const logger = loggerMaker("rngdle");

type Interaction = ChatInputCommandInteraction<"cached" | "raw">;
type Config = ConfigProvider<RngdleConfigSchema>;

const ephemeral = { flags: MessageFlags.Ephemeral } as const;
const noPings = { allowedMentions: NO_MENTIONS } as const;

async function register(interaction: Interaction, config: Config) {
  const { guildId } = interaction;
  const member = interaction.options.getUser("member", true);
  const username = interaction.options.getString("username", true).trim();
  if (!username) {
    await interaction.reply({
      content: config.t("admin.register.notFound", { username }),
      ...ephemeral,
    });
    return;
  }
  await interaction.deferReply(ephemeral);

  const outcome = await linking.linkAccount(guildId, member.id, username);
  if (outcome.kind === "notFound" || outcome.kind === "unreachable") {
    await interaction.editReply(
      config.t(`admin.register.${outcome.kind}`, { username })
    );
    return;
  }

  if (outcome.kind === "conflict") {
    await interaction.editReply({
      content: config.t("admin.register.conflict", {
        username,
        user: `<@${outcome.userId}>`,
      }),
      ...noPings,
    });
    return;
  }

  logger.info(
    `Account ${outcome.kind} | guildId = ${guildId} | userId = ${member.id} | username = ${username} | by = ${interaction.user.id}`
  );
  await interaction.editReply({
    content: config.t(`admin.register.${outcome.kind}`, {
      user: `<@${member.id}>`,
      username,
      count: outcome.count,
    }),
    ...noPings,
  });
}

async function unregister(interaction: Interaction, config: Config) {
  const member = interaction.options.getUser("member", true);
  await interaction.deferReply(ephemeral);
  const deleted = await sync.exclusive(interaction.guildId, () =>
    store.unregister(interaction.guildId, member.id)
  );
  await interaction.editReply({
    content: config.t(deleted ? "admin.delete.done" : "admin.delete.none", {
      user: `<@${member.id}>`,
    }),
    ...noPings,
  });
}

async function show(interaction: Interaction, config: Config) {
  const accounts = await store.accounts(interaction.guildId);
  await interaction.reply(
    accounts.length === 0
      ? { content: config.t("admin.show.empty"), ...ephemeral }
      : {
          embeds: [
            new EmbedBuilder()
              .setTitle(
                config.t("admin.show.title", { count: accounts.length })
              )
              .setDescription(
                accounts
                  .map((a) => `<@${a.userId}> → \`${a.username}\``)
                  .join("\n")
                  .slice(0, 4096)
              )
              .setColor(Colors.SkyBlue),
          ],
          ...ephemeral,
          ...noPings,
        }
  );
}

async function refresh(interaction: Interaction, config: Config) {
  await interaction.deferReply(ephemeral);
  const full = interaction.options.getBoolean("full") ?? false;
  try {
    const report = await sync.syncGuild(interaction.guildId, full);
    await interaction.editReply(
      report.accounts === 0
        ? config.t("admin.show.empty")
        : config.t("admin.refresh.done", { ...report })
    );
  } catch (err) {
    if (!(err instanceof FullSyncCooldownError)) {
      throw err;
    }
    await interaction.editReply(
      config.t("admin.refresh.cooldown", {
        // Rounded up: the cooldown is not over before that second.
        time: time(
          Math.ceil(err.retryAt.getTime() / 1000),
          TimestampStyles.RelativeTime
        ),
      })
    );
  }
}

async function clear(interaction: Interaction, config: Config) {
  await interaction.deferReply(ephemeral);
  const count = await sync.exclusive(interaction.guildId, () =>
    store.clearRolls(interaction.guildId)
  );
  logger.info(
    `Rolls cleared | guildId = ${interaction.guildId} | count = ${count} | by = ${interaction.user.id}`
  );
  await interaction.editReply(config.t("admin.clear.done", { count }));
}

const subcommands: Record<
  string,
  (interaction: Interaction, config: Config) => Promise<void>
> = { register, delete: unregister, show, refresh, clear };

export default declareCommand<RngdleConfigSchema>({
  requiresAdmin: true,

  data: new SlashCommandBuilder()
    .setName("rngdle-admin")
    .setDescription("RNGdle admin commands")
    .setDescriptionLocalizations({ fr: "Administration RNGdle" })
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .setContexts([InteractionContextType.Guild])
    .addSubcommand((sub) =>
      sub
        .setName("register")
        .setDescription("Link a member to their RNGdle account")
        .setDescriptionLocalizations({
          fr: "Lier un membre à son compte RNGdle",
        })
        .addUserOption((option) =>
          option
            .setName("member")
            .setDescription("Member to link")
            .setDescriptionLocalizations({ fr: "Membre à lier" })
            .setRequired(true)
        )
        .addStringOption((option) =>
          option
            .setName("username")
            .setDescription("RNGdle username")
            .setDescriptionLocalizations({ fr: "Pseudo RNGdle" })
            .setMaxLength(USERNAME_MAX_LENGTH)
            .setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("delete")
        .setDescription("Unlink a member and delete their rolls")
        .setDescriptionLocalizations({
          fr: "Délier un membre et supprimer ses tirages",
        })
        .addUserOption((option) =>
          option
            .setName("member")
            .setDescription("Member to unlink")
            .setDescriptionLocalizations({ fr: "Membre à délier" })
            .setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("show")
        .setDescription("List the linked accounts")
        .setDescriptionLocalizations({ fr: "Lister les comptes liés" })
    )
    .addSubcommand((sub) =>
      sub
        .setName("refresh")
        .setDescription("Download the latest rolls now")
        .setDescriptionLocalizations({
          fr: "Télécharger les derniers tirages maintenant",
        })
        .addBooleanOption((option) =>
          option
            .setName("full")
            .setDescription("Download every roll again, not only new ones")
            .setDescriptionLocalizations({
              fr: "Retélécharger tous les tirages, pas seulement les nouveaux",
            })
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("clear")
        .setDescription("Delete this server's stored rolls")
        .setDescriptionLocalizations({
          fr: "Supprimer les tirages enregistrés sur ce serveur",
        })
    ),

  async execute(interaction, config) {
    if (interaction.inGuild()) {
      await subcommands[interaction.options.getSubcommand()]?.(
        interaction,
        config
      );
    }
  },
});
