import { declareService, type Service } from "#lib/module/service.js";
import prisma from "#lib/runtime/database.js";
import { isLiveSource } from "#modules/chess/sites/sources.js";
import type { ChessPlatform } from "#modules/chess/types.js";

export type LinkedAccounts = Partial<Record<ChessPlatform, string>>;

/** Persists linked Lichess and Chess.com usernames per Discord user. */
class ChessAccountService implements Service {
  async getForUser(userId: string): Promise<LinkedAccounts> {
    const rows = await prisma.chessAccount.findMany({
      where: { userId },
    });
    const accounts: LinkedAccounts = {};
    for (const row of rows) {
      if (isLiveSource(row.platform)) {
        accounts[row.platform] = row.username;
      }
    }
    return accounts;
  }

  async get(userId: string, platform: ChessPlatform): Promise<string | null> {
    const row = await prisma.chessAccount.findUnique({
      where: { userId_platform: { userId, platform } },
    });
    return row?.username ?? null;
  }

  async link(
    userId: string,
    platform: ChessPlatform,
    username: string,
    isVerified = false
  ): Promise<void> {
    await prisma.chessAccount.upsert({
      where: { userId_platform: { userId, platform } },
      create: { userId, platform, username, isVerified },
      update: { username, isVerified },
    });
  }

  async unlink(userId: string, platform: ChessPlatform): Promise<boolean> {
    const result = await prisma.chessAccount.deleteMany({
      where: { userId, platform },
    });
    return result.count > 0;
  }

  async removeUser(userId: string): Promise<void> {
    await prisma.chessAccount.deleteMany({
      where: { userId },
    });
  }
}

export default declareService(new ChessAccountService());
