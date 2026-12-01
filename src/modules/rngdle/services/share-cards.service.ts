import {
  AttachmentBuilder,
  MessageFlags,
  type Client,
  type Message,
} from "discord.js";
import { NO_MENTIONS_REPLY } from "#lib/discord/mentions.js";
import { canReplyWithFile } from "#lib/discord/permissions.js";
import { resolvePlayers } from "#lib/discord/players.js";
import type { ConfigProvider } from "#lib/module/config.js";
import { declareService, type Service } from "#lib/module/service.js";
import { loggerMaker } from "#lib/runtime/logger.js";
import type { TFunction } from "#lib/text/i18n.js";
import {
  DAY_MS,
  nextUtcMidnight,
  startOfUtcDay,
} from "#modules/rngdle/days.js";
import { parseShare, type SharedRoll } from "#modules/rngdle/parsing/share.js";
import { renderRollCard } from "#modules/rngdle/rendering/roll-card.js";
import type { RngdleConfigSchema } from "#modules/rngdle/rngdle.config.js";
import {
  cardBadges,
  computeHighlights,
  rollCardData,
  rollCardLabels,
  type CardRoll,
  type CardSource,
} from "#modules/rngdle/share-cards.js";
import rollBadges from "./badges.service.js";
import store, { type Account, type StoredRoll } from "./store.service.js";
import sync from "./sync.service.js";

const logger = loggerMaker("rngdle");

const CARD_NAME = "rngdle-roll.png";
const CHECK_WINDOW_MS = 10 * 60 * 1000;
// Checks of rngdle.com a member may trigger in a window, back to back: a roll
// made logged out, maybe another, then the recorded one. The calculator gets
// one, as an unlinked member's result is checked only before the day's card.
const CHECKS_PER_WINDOW = { rngdle: 3, calculator: 1 } as const;

type Config = ConfigProvider<RngdleConfigSchema>;

interface CardContext {
  client: Client;
  guildId: string;
  t: TFunction;
  locale: string;
}

async function linkedHighlights(context: CardContext, roll: CardRoll) {
  const day = startOfUtcDay(roll.rolledAt);
  const [previous, today] = await Promise.all([
    store.rolls(context.guildId, { userId: roll.userId, to: day }),
    store.rolls(context.guildId, { from: day, to: nextUtcMidnight(day) }),
  ]);
  return computeHighlights(context.t, roll, previous, today, context.locale);
}

async function buildCard(
  context: CardContext,
  roll: CardRoll,
  shared: SharedRoll | null,
  source: CardSource
): Promise<Buffer> {
  const [table, remote, players, highlights] = await Promise.all([
    store.scoreTable(),
    source === "pasted" ? null : rollBadges.fetchRollBadges(roll.number),
    resolvePlayers(context.client, context.guildId, [roll.userId]),
    source === "linked" ? linkedHighlights(context, roll) : Promise.resolve([]),
  ]);
  const { badges, badgeCount } = cardBadges(roll, remote, shared);
  return renderRollCard(
    rollCardData(context.t, context.locale, {
      roll,
      shared,
      source,
      table,
      player: players.get(roll.userId),
      badges,
      badgeCount,
      highlights,
    }),
    rollCardLabels(context.t, context.locale, badgeCount)
  );
}

interface Verified {
  roll: CardRoll;
  linked: boolean;
}

type Source = keyof typeof CHECKS_PER_WINDOW;

const checkKey = (guildId: string, userId: string, source: Source) =>
  `${guildId}:${userId}:${source}`;

// The member's rolls of the pasted result's day and of the day before.
function recentRolls(account: Account, today: Date): Promise<StoredRoll[]> {
  return store.rolls(account.guildId, {
    userId: account.userId,
    from: new Date(today.getTime() - DAY_MS),
  });
}

function findPasted(
  recent: StoredRoll[],
  pasted: CardRoll
): StoredRoll | undefined {
  return recent.find((roll) => roll.number === pasted.number);
}

// The pasted roll once the member's rolls are downloaded, null when
// rngdle.com did not record it, undefined when it could not be asked.
async function refreshedRoll(
  account: Account,
  pasted: CardRoll,
  today: Date
): Promise<StoredRoll | null | undefined> {
  try {
    await sync.refreshAccount(account);
  } catch (err) {
    logger.warn(
      { err },
      `Could not check a shared roll | guildId = ${account.guildId} | username = ${account.username}`
    );
    return undefined;
  }
  return findPasted(await recentRolls(account, today), pasted) ?? null;
}

async function calculatorRoll(pasted: CardRoll): Promise<CardRoll | null> {
  const remote = await rollBadges.fetchRollBadges(pasted.number);
  return remote?.score === pasted.score ? pasted : null;
}

class RngdleShareCards implements Service {
  /**
   * Each member's current window of checks, per source: when it started, how
   * many checks it allowed, and the rolls rngdle.com was asked for in vain.
   */
  private readonly checkWindows = new Map<
    string,
    { start: number; count: number; missed: Set<number> }
  >();

  async pruneCards(now = new Date()): Promise<void> {
    await store.pruneCardClaims(
      new Date(startOfUtcDay(now).getTime() - DAY_MS)
    );
  }

  async answerShare(
    message: Message,
    config: Config | undefined
  ): Promise<void> {
    if (
      !config?.get("shareCards") ||
      message.author.bot ||
      !message.inGuild() ||
      message.channelId !== config.get("leaderboardChannel")?.id
    ) {
      return;
    }
    const shared = parseShare(message.content);
    if (!shared || !canReplyWithFile(message)) {
      return;
    }

    const { guildId } = message;
    const userId = message.author.id;
    const pasted: CardRoll = {
      userId,
      number: shared.number,
      score: shared.score,
      badgeCount: shared.badges.length + shared.hiddenBadges,
      rolledAt: message.createdAt,
    };
    const verified = await this.verify(guildId, userId, pasted);
    const day = verified && startOfUtcDay(verified.roll.rolledAt);
    const claimed =
      verified !== null &&
      day !== null &&
      (await store.claimCard(guildId, userId, day));
    // A linked member who pastes again a roll already shown keeps its real
    // data, as long as the text matches what rngdle.com recorded.
    const genuine =
      verified !== null &&
      (claimed || (verified.linked && verified.roll.score === pasted.score));
    let source: CardSource = "pasted";
    if (genuine) {
      source = verified.linked ? "linked" : "calculator";
    }
    try {
      const image = await buildCard(
        { client: message.client, guildId, t: config.t, locale: config.locale },
        genuine ? verified.roll : pasted,
        // Only the badges of the pasted text may reach a verified card, when
        // the calculator does not answer: nothing else lists them.
        shared,
        source
      );
      await message.reply({
        files: [new AttachmentBuilder(image, { name: CARD_NAME })],
        allowedMentions: NO_MENTIONS_REPLY,
        // The pasted result already notified the channel: no second push.
        flags: MessageFlags.SuppressNotifications,
      });
    } catch (err) {
      if (claimed) {
        await store.releaseCard(guildId, userId, day);
      }
      throw err;
    }
  }

  private windowOf(guildId: string, userId: string, source: Source) {
    const key = checkKey(guildId, userId, source);
    const now = Date.now();
    let current = this.checkWindows.get(key);
    if (!current || now - current.start >= CHECK_WINDOW_MS) {
      current = { start: now, count: 0, missed: new Set() };
      this.checkWindows.set(key, current);
    }
    return current;
  }

  // The windows are kept per source: a member who links their account is
  // checked on rngdle.com at once, even if the calculator checked a result a
  // minute before.
  private mayCheck(guildId: string, userId: string, source: Source): boolean {
    const current = this.windowOf(guildId, userId, source);
    if (current.count >= CHECKS_PER_WINDOW[source]) {
      return false;
    }
    current.count++;
    return true;
  }

  /**
   * rngdle.com answered without the pasted roll: pasted again by mistake, it
   * is not asked for again, and the window's other checks are kept for the
   * member's recorded roll.
   */
  private rememberMiss(guildId: string, userId: string, number: number): void {
    this.windowOf(guildId, userId, "rngdle").missed.add(number);
  }

  private alreadyMissed(guildId: string, userId: string, number: number) {
    return this.windowOf(guildId, userId, "rngdle").missed.has(number);
  }

  /** rngdle.com did not answer: not asked again before the window ends. */
  private closeWindow(guildId: string, userId: string): void {
    this.windowOf(guildId, userId, "rngdle").count = CHECKS_PER_WINDOW.rngdle;
  }

  // Checks a pasted result against the rolls rngdle.com recorded (linked
  // member), up to 3 times in 10 minutes, or against the calculator (unlinked
  // member), once in 10 minutes. A roll rngdle.com was just asked for in vain
  // is not asked for again, and a request that fails closes the window. An
  // unlinked member's result is checked only before the day's card; a
  // linked member's, until the day's roll is downloaded: rngdle.com records
  // one a day, so another number cannot be found there. A card drawn before
  // linking does not count, the member's roll is still to be downloaded. Any
  // other result gets an unverified card, drawn without a single request.
  private async verify(
    guildId: string,
    userId: string,
    pasted: CardRoll
  ): Promise<Verified | null> {
    const account = await store.account(guildId, userId);
    const today = startOfUtcDay(pasted.rolledAt);
    const recent = account ? await recentRolls(account, today) : [];
    const known = findPasted(recent, pasted);
    if (known) {
      return { roll: known, linked: true };
    }
    const settled = account
      ? recent.some((roll) => roll.rolledAt >= today)
      : await store.hasCard(guildId, userId, today);
    if (
      settled ||
      (account && this.alreadyMissed(guildId, userId, pasted.number)) ||
      !this.mayCheck(guildId, userId, account ? "rngdle" : "calculator")
    ) {
      return null;
    }
    if (account) {
      const roll = await refreshedRoll(account, pasted, today);
      if (roll === null) {
        this.rememberMiss(guildId, userId, pasted.number);
      } else if (roll === undefined) {
        this.closeWindow(guildId, userId);
      }
      return roll ? { roll, linked: true } : null;
    }
    const roll = await calculatorRoll(pasted);
    return roll && { roll, linked: false };
  }
}

export default declareService(new RngdleShareCards());
