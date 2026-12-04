import { declareService, type Service } from "#lib/module/service.js";
import prisma from "#lib/runtime/database.js";
import { isChessSite } from "#modules/chess/sites/sources.js";
import type { ChessSite } from "#modules/chess/types.js";

export type LinkedAccounts = Partial<Record<ChessSite, string>>;

/** Persists linked Lichess and Chess.com usernames per Discord user. */
class ChessAccountService implements Service {
  async getForUser(userId: string): Promise<LinkedAccounts> {
    const rows = await prisma.chessAccount.findMany({
      where: { userId },
    });
    const accounts: LinkedAccounts = {};
    for (const row of rows) {
      if (isChessSite(row.platform)) {
        accounts[row.platform] = row.username;
      }
    }
    return accounts;
  }

  async link(
    userId: string,
    platform: ChessSite,
    username: string
  ): Promise<void> {
    await prisma.chessAccount.upsert({
      where: { userId_platform: { userId, platform } },
      create: { userId, platform, username },
      update: { username },
    });
  }

  async unlink(userId: string, platform: ChessSite): Promise<boolean> {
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
