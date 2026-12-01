import { readFileSync } from "node:fs";
import { declareService, type Service } from "#lib/module/service.js";
import prisma from "#lib/runtime/database.js";
import { RevisionCounter } from "#lib/runtime/revision-cache.js";
import type { RemoteRoll } from "#modules/rngdle/parsing/remote-rolls.js";
import {
  isPlausibleTable,
  ScoreTable,
  type CompressedTable,
} from "#modules/rngdle/scoring/score-table.js";

const SNAPSHOT = new URL("../assets/score-table.json", import.meta.url);

export interface Account {
  guildId: string;
  userId: string;
  username: string;
}

export interface StoredRoll {
  userId: string;
  number: number;
  score: number;
  badgeCount: number;
  rolledAt: Date;
}

export interface DateRange {
  from?: Date;
  to?: Date;
}

export interface RollFilter extends DateRange {
  userId?: string;
  byScore?: boolean;
}

function rolledAtWhere({ from, to }: DateRange) {
  return (
    (from || to) && {
      rolledAt: {
        ...(from && { gte: from }),
        ...(to && { lt: to }),
      },
    }
  );
}

export type RegisterResult = "created" | "renamed" | "unchanged";

function loadTable(data: unknown): ScoreTable | null {
  const valid =
    typeof data === "object" &&
    data !== null &&
    Object.values(data).every((percent) => typeof percent === "number") &&
    isPlausibleTable(data as CompressedTable);
  return valid ? new ScoreTable(data as CompressedTable) : null;
}

class RngdleStore implements Service {
  private readonly revisions = new RevisionCounter();
  private table: Promise<ScoreTable> | null = null;

  revision(guildId: string): number {
    return this.revisions.get(guildId);
  }

  private touch(guildId: string): void {
    this.revisions.bump(guildId);
  }

  async register(
    guildId: string,
    userId: string,
    username: string
  ): Promise<RegisterResult> {
    const key = { guildId_userId: { guildId, userId } };
    const existing = await prisma.rngdleAccount.findUnique({ where: key });
    if (existing?.username === username) {
      return "unchanged";
    }

    await prisma.$transaction([
      prisma.rngdleRoll.deleteMany({ where: { guildId, userId } }),
      ...(existing
        ? []
        : [prisma.rngdleReminder.deleteMany({ where: { guildId, userId } })]),
      prisma.rngdleAccount.upsert({
        where: key,
        create: { guildId, userId, username },
        update: { username },
      }),
    ]);
    this.touch(guildId);
    return existing ? "renamed" : "created";
  }

  async unregister(guildId: string, userId: string): Promise<boolean> {
    const [, deleted] = await prisma.$transaction([
      prisma.rngdleRoll.deleteMany({ where: { guildId, userId } }),
      prisma.rngdleAccount.deleteMany({ where: { guildId, userId } }),
      prisma.rngdleReminder.deleteMany({ where: { guildId, userId } }),
    ]);
    if (deleted.count > 0) {
      this.touch(guildId);
    }
    return deleted.count > 0;
  }

  async deleteMember(guildId: string, userId: string): Promise<void> {
    const where = { guildId, userId };
    await prisma.$transaction([
      prisma.rngdleRoll.deleteMany({ where }),
      prisma.rngdleAccount.deleteMany({ where }),
      prisma.rngdleReminder.deleteMany({ where }),
      prisma.rngdleCardClaim.deleteMany({ where }),
    ]);
    this.touch(guildId);
  }

  async setReminder(
    guildId: string,
    userId: string,
    enabled: boolean
  ): Promise<void> {
    if (!enabled) {
      await prisma.rngdleReminder.deleteMany({ where: { guildId, userId } });
      return;
    }
    await prisma.rngdleReminder.upsert({
      where: { guildId_userId: { guildId, userId } },
      create: { guildId, userId },
      update: {},
    });
  }

  async pendingReminders(guildId: string, since: Date): Promise<string[]> {
    const subscribed = (
      await prisma.rngdleReminder.findMany({
        where: { guildId },
        orderBy: { userId: "asc" },
        select: { userId: true },
      })
    ).map((row) => row.userId);
    if (subscribed.length === 0) {
      return [];
    }

    const [linked, rolled] = await Promise.all([
      prisma.rngdleAccount.findMany({
        where: { guildId, userId: { in: subscribed } },
        select: { userId: true },
      }),
      prisma.rngdleRoll.findMany({
        where: {
          guildId,
          userId: { in: subscribed },
          rolledAt: { gte: since },
        },
        select: { userId: true },
        distinct: ["userId"],
      }),
    ]);
    const linkedIds = new Set(linked.map((row) => row.userId));
    const rolledIds = new Set(rolled.map((row) => row.userId));
    return subscribed.filter(
      (userId) => linkedIds.has(userId) && !rolledIds.has(userId)
    );
  }

  async claimCard(
    guildId: string,
    userId: string,
    day: Date
  ): Promise<boolean> {
    const { count } = await prisma.rngdleCardClaim.createMany({
      data: [{ guildId, userId, day }],
      skipDuplicates: true,
    });
    return count > 0;
  }

  async hasCard(guildId: string, userId: string, day: Date): Promise<boolean> {
    const count = await prisma.rngdleCardClaim.count({
      where: { guildId, userId, day },
    });
    return count > 0;
  }

  async releaseCard(guildId: string, userId: string, day: Date): Promise<void> {
    await prisma.rngdleCardClaim.deleteMany({
      where: { guildId, userId, day },
    });
  }

  async pruneCardClaims(before: Date): Promise<void> {
    await prisma.rngdleCardClaim.deleteMany({
      where: { day: { lt: before } },
    });
  }

  accounts(guildId: string): Promise<Account[]> {
    return prisma.rngdleAccount.findMany({
      where: { guildId },
      orderBy: { username: "asc" },
    });
  }

  account(guildId: string, userId: string): Promise<Account | null> {
    return prisma.rngdleAccount.findUnique({
      where: { guildId_userId: { guildId, userId } },
    });
  }

  accountByUsername(
    guildId: string,
    username: string
  ): Promise<Account | null> {
    return prisma.rngdleAccount.findFirst({
      where: { guildId, username: { equals: username, mode: "insensitive" } },
    });
  }

  async clearRolls(guildId: string): Promise<number> {
    const { count } = await prisma.rngdleRoll.deleteMany({
      where: { guildId },
    });
    this.touch(guildId);
    return count;
  }

  async latestRollDate(guildId: string, userId: string): Promise<Date | null> {
    const latest = await prisma.rngdleRoll.findFirst({
      where: { guildId, userId },
      orderBy: { rolledAt: "desc" },
      select: { rolledAt: true },
    });
    return latest?.rolledAt ?? null;
  }

  async saveRolls(
    { guildId, userId }: Account,
    rolls: RemoteRoll[]
  ): Promise<{ inserted: number; updated: number }> {
    if (rolls.length === 0) {
      return { inserted: 0, updated: 0 };
    }

    const known = new Map(
      (
        await prisma.rngdleRoll.findMany({
          where: { guildId, rollId: { in: rolls.map((roll) => roll.id) } },
          select: { rollId: true, score: true, badgeCount: true },
        })
      ).map((roll) => [roll.rollId, roll])
    );
    const fresh = rolls.filter((roll) => !known.has(roll.id));
    const changed = rolls.filter((roll) => {
      const stored = known.get(roll.id);
      return (
        stored !== undefined &&
        (stored.score !== BigInt(roll.score) ||
          stored.badgeCount !== roll.badgeCount)
      );
    });

    const [created] = await prisma.$transaction([
      prisma.rngdleRoll.createMany({
        data: fresh.map((roll) => ({
          guildId,
          userId,
          rollId: roll.id,
          number: roll.number,
          score: BigInt(roll.score),
          badgeCount: roll.badgeCount,
          rolledAt: roll.rolledAt,
        })),
        skipDuplicates: true,
      }),
      ...changed.map((roll) =>
        prisma.rngdleRoll.update({
          where: { guildId_rollId: { guildId, rollId: roll.id } },
          data: { score: BigInt(roll.score), badgeCount: roll.badgeCount },
        })
      ),
    ]);

    if (created.count > 0 || changed.length > 0) {
      this.touch(guildId);
    }
    return { inserted: created.count, updated: changed.length };
  }

  async rolls(guildId: string, filter: RollFilter = {}): Promise<StoredRoll[]> {
    const rolls = await prisma.rngdleRoll.findMany({
      where: {
        guildId,
        ...(filter.userId && { userId: filter.userId }),
        ...rolledAtWhere(filter),
      },
      orderBy: filter.byScore
        ? [{ score: "desc" }, { rolledAt: "asc" }]
        : { rolledAt: "asc" },
      select: {
        userId: true,
        number: true,
        score: true,
        badgeCount: true,
        rolledAt: true,
      },
    });
    return rolls.map((roll) => ({ ...roll, score: Number(roll.score) }));
  }

  scoreTable(): Promise<ScoreTable> {
    if (!this.table) {
      this.table = prisma.rngdleScoreTable
        .findUnique({ where: { id: 1 } })
        .then(
          (stored) =>
            loadTable(stored?.data) ??
            new ScoreTable(JSON.parse(readFileSync(SNAPSHOT, "utf8")))
        );
      this.table.catch(() => {
        this.table = null;
      });
    }
    return this.table;
  }

  async replaceScoreTable(data: CompressedTable): Promise<boolean> {
    if ((await this.scoreTable()).equals(data)) {
      return false;
    }
    await prisma.rngdleScoreTable.upsert({
      where: { id: 1 },
      create: { id: 1, data },
      update: { data },
    });
    this.table = Promise.resolve(new ScoreTable(data));
    return true;
  }
}

export default declareService(new RngdleStore());
