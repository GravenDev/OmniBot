import {
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
} from "discord.js";
import { replyEphemeral } from "#lib/discord/reply.js";
import { declareInteractionHandler } from "#lib/module/interaction.js";
import { loggerMaker } from "#lib/runtime/logger.js";
import type { TFunction } from "#lib/text/i18n.js";
import { formatPly, formatPlyRange } from "#modules/chess/moves-range.js";
import analyses, {
  analysisErrorKey,
} from "#modules/chess/services/analyses.service.js";
import autoplay from "#modules/chess/services/autoplay.service.js";
import store from "#modules/chess/services/session.service.js";
import views from "#modules/chess/services/views.service.js";
import type { ChessSession, ChessView } from "#modules/chess/types.js";
import {
  type BusyAction,
  type ChessMessage,
  withNotice,
} from "#modules/chess/views.js";
import { applyPatch, ownedSession } from "./common.js";
import { beginButtonEdit, queuedButtonEdit } from "./response.js";

const logger = loggerMaker("chess");

/** Prevents concurrent WebP encodes on the same session. */
export const animatingSessions = new Set<string>();

export const JUMP_MODAL_ID = "chess-jump";
export const JUMP_FIELD_ID = "move";
export const RANGE_MODAL_ID = "chess-range";
export const RANGE_FIELD_ID = "range";

function jumpModal(
  session: ChessSession,
  t: TFunction,
  locale?: string
): ModalBuilder {
  const input = new TextInputBuilder()
    .setCustomId(JUMP_FIELD_ID)
    .setStyle(TextInputStyle.Short)
    .setPlaceholder(t("viewer.jumpPlaceholder"))
    .setMaxLength(16)
    .setRequired(true);
  if (session.ply > 0) {
    input.setValue(
      formatPly(session.ply, session.parsed?.positions[0], locale)
    );
  }
  return new ModalBuilder()
    .setCustomId(`${JUMP_MODAL_ID}:${session.id}`)
    .setTitle(t("viewer.jumpTitle"))
    .addLabelComponents(
      new LabelBuilder({ label: t("viewer.jumpLabel") }).setTextInputComponent(
        input
      )
    );
}

function rangeModal(
  session: ChessSession,
  t: TFunction,
  locale?: string
): ModalBuilder {
  const input = new TextInputBuilder()
    .setCustomId(RANGE_FIELD_ID)
    .setStyle(TextInputStyle.Short)
    .setPlaceholder(t("viewer.rangePlaceholder"))
    .setMaxLength(32)
    .setRequired(false);
  const formatted = formatPlyRange(
    session.range,
    session.parsed?.steps.length ?? 0,
    session.parsed?.positions[0],
    locale
  );
  if (formatted) input.setValue(formatted);
  return new ModalBuilder()
    .setCustomId(`${RANGE_MODAL_ID}:${session.id}`)
    .setTitle(t("viewer.rangeTitle"))
    .addLabelComponents(
      new LabelBuilder({ label: t("viewer.rangeLabel") }).setTextInputComponent(
        input
      )
    );
}

const VALID_ACTIONS = new Set([
  "analyse",
  "report",
  "board",
  "opponent",
  "animate",
  "jump",
  "range",
]);

async function handleAnimate(
  interaction: ButtonInteraction,
  session: ChessSession,
  t: TFunction
): Promise<void> {
  if (animatingSessions.has(session.id)) {
    await interaction.deferUpdate();
    return;
  }
  if (session.animated) {
    const drawn = await queuedButtonEdit(interaction, session.id, async () => {
      const live = store.get(session.id);
      if (!live) return null;
      return views.chessView(applyPatch(live, { animated: false }), t);
    });
    if (!drawn) await replyEphemeral(interaction, t("error.expired"));
    return;
  }
  animatingSessions.add(session.id);
  try {
    const edit = await beginButtonEdit(interaction);
    // Read once the busy view is up: an autoplay move landing while the press
    // was acknowledged is drawn before it, and must not void the animation.
    const startRevision = await autoplay.exclusive(session.id, async () => {
      await edit(await views.chessView(session, t, true, { busy: "animate" }));
      return session.revision;
    });
    // Posted in the queue, which stops a ▶ pressed on the busy view: an
    // autoplay left running would encode a new animation every move.
    try {
      const animated = await views.chessView({ ...session, animated: true }, t);
      await autoplay.exclusive(session.id, async () => {
        if (session.revision !== startRevision) return;
        applyPatch(session, { animated: true });
        await edit(animated);
      });
    } catch (error) {
      logger.error({ err: error }, "Chess animation failed from viewer");
      await autoplay.exclusive(session.id, async () => {
        if (session.revision !== startRevision) return;
        await edit(
          withNotice(await views.chessView(session, t), t("error.animation"))
        );
      });
    }
  } finally {
    animatingSessions.delete(session.id);
  }
}

async function handleAnalysis(
  interaction: ButtonInteraction,
  session: ChessSession,
  action: BusyAction,
  patch: Partial<ChessSession>,
  t: TFunction
): Promise<void> {
  if (session.pendingAnalysis) {
    await interaction.deferUpdate();
    return;
  }

  const edit = await queuedButtonEdit(interaction, session.id, async () => {
    const live = store.get(session.id);
    if (!live) return null;
    applyPatch(live, { view: "board", animated: false });
    const current = await views.chessView(live, t, true, { busy: action });
    return withNotice(current, t("viewer.analysing"));
  });
  if (!edit) {
    await replyEphemeral(interaction, t("error.expired"));
    return;
  }

  try {
    await analyses.run(session);
  } catch (error) {
    logger.error({ err: error }, "Chess analysis failed from viewer");
    await autoplay.exclusive(session.id, async () => {
      const current = await views.chessView(session, t);
      await edit(withNotice(current, t(analysisErrorKey(error))));
    });
    return;
  }

  const ephemeral =
    interaction.message?.flags?.has(MessageFlags.Ephemeral) ?? false;
  let result: ChessMessage | undefined;
  try {
    await autoplay.exclusive(session.id, async () => {
      applyPatch(session, patch);
      result = await views.chessView(session, t, ephemeral);
      await edit(result);
    });
  } catch (error) {
    if (!result) throw error;
    logger.error(
      { err: error },
      "Chess result message update failed from viewer"
    );
    await interaction.followUp(result);
  }
}

export default declareInteractionHandler<ButtonInteraction>({
  customId: "chess-action",
  access: "everyone",
  check: (interaction): interaction is ButtonInteraction =>
    interaction.isButton(),
  async execute(interaction, [sessionId, action], config) {
    if (!VALID_ACTIONS.has(action ?? "")) {
      await replyEphemeral(interaction, config.t("error.invalid"));
      return;
    }
    const session = await ownedSession(interaction, sessionId!, config.t);
    if (!session) return;
    if (!session.parsed) {
      await replyEphemeral(interaction, config.t("error.pgn"));
      return;
    }

    if (action === "jump") {
      await interaction.showModal(jumpModal(session, config.t, config.locale));
      return;
    }
    if (action === "range") {
      await interaction.showModal(rangeModal(session, config.t, config.locale));
      return;
    }
    if (action === "animate") {
      await handleAnimate(interaction, session, config.t);
      return;
    }

    if (action === "opponent" && !session.analysis) {
      await replyEphemeral(interaction, config.t("error.invalid"));
      return;
    }

    const patchOf = (live: ChessSession): Partial<ChessSession> =>
      action === "opponent"
        ? {
            side: live.side === "white" ? "black" : "white",
            view: "report",
            animated: false,
          }
        : { view: action as ChessView, animated: false };

    if (action === "board" || session.analysis) {
      const drawn = await queuedButtonEdit(
        interaction,
        session.id,
        async () => {
          const live = store.get(session.id);
          if (!live) return null;
          return views.chessView(applyPatch(live, patchOf(live)), config.t);
        }
      );
      if (!drawn) await replyEphemeral(interaction, config.t("error.expired"));
      return;
    }

    await handleAnalysis(
      interaction,
      session,
      action as BusyAction,
      patchOf(session),
      config.t
    );
  },
});
