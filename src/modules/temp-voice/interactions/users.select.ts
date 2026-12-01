import type { GuildMember, UserSelectMenuInteraction } from "discord.js";
import { NO_MENTIONS } from "#lib/discord/mentions.js";
import { declareInteractionHandler } from "#lib/module/interaction.js";
import { USERS_ID } from "#modules/temp-voice/panel.js";
import actions, {
  type ActionContext,
  type Outcome,
} from "#modules/temp-voice/services/actions.service.js";
import type { TempVoiceConfigSchema } from "#modules/temp-voice/temp-voice.config.js";
import { notifyRow, outcomeText } from "#modules/temp-voice/views.js";

const none: Outcome = { ok: false, key: "select.noMember" };

const ACTIONS: Record<
  string,
  (ctx: ActionContext, members: GuildMember[]) => Promise<Outcome>
> = {
  trust: (ctx, members) => actions.trust(ctx, members),
  block: (ctx, members) => actions.block(ctx, members),
};

export default declareInteractionHandler<
  UserSelectMenuInteraction,
  TempVoiceConfigSchema
>({
  customId: USERS_ID,
  access: "everyone",
  check: (interaction): interaction is UserSelectMenuInteraction =>
    interaction.isUserSelectMenu(),
  async execute(interaction, [action, channelId], config) {
    const run = action ? ACTIONS[action] : undefined;
    if (!interaction.inCachedGuild() || !channelId) {
      return;
    }
    if (!run) {
      await interaction.update({
        content: config.t("panel.expired"),
        components: [],
      });
      return;
    }
    await interaction.deferUpdate();
    const members = [...interaction.members.values()];
    let added: string[] = [];
    const outcome =
      members.length === 0
        ? none
        : await actions.withChannel(
            interaction.guild,
            channelId,
            interaction.member,
            config,
            async (ctx) => {
              const before = new Set(ctx.row.trusted);
              const result = await run(ctx, members);
              added = ctx.row.trusted.filter((id) => !before.has(id));
              return result;
            }
          );
    const offerNotice = action === "trust" && outcome.ok && added.length > 0;
    if (offerNotice) {
      actions.rememberNotice(interaction.id, added);
    }
    await interaction.editReply({
      content: outcomeText(config.t, outcome),
      components: offerNotice
        ? [notifyRow(config.t, channelId, interaction.id)]
        : [],
      allowedMentions: NO_MENTIONS,
    });
  },
});
