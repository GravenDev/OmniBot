import { randomUUID } from "node:crypto";
import { declareService, type Service } from "#lib/module/service.js";
import type { LiveGame } from "#modules/chess/live/types.js";

const TTL_MS = 60 * 60 * 1000;
/** A member's older copies make room for new ones; their buttons say expired. */
const MAX_PER_MEMBER = 5;
const MAX_SNAPSHOTS = 1_000;

interface SnapshotEntry {
  game: LiveGame;
  memberId: string;
  expiresAt: number;
}

/**
 * A private board is a snapshot: its buttons browse the position it was opened
 * at instead of reading the watched game again on every click. Kept in memory,
 * never in the database, which only holds games still in progress.
 */
class LiveSnapshotStore implements Service {
  private readonly entries = new Map<string, SnapshotEntry>();

  /** `memberId` is who opened the copy, not who started the watch. */
  create(game: LiveGame, memberId: string): LiveGame {
    this.prune();
    this.makeRoom(memberId);
    const snapshot = { ...game, id: randomUUID() };
    this.entries.set(snapshot.id, {
      game: snapshot,
      memberId,
      expiresAt: Date.now() + TTL_MS,
    });
    return { ...snapshot };
  }

  get(id: string): LiveGame | null {
    this.prune();
    const entry = this.entries.get(id);
    if (!entry) return null;
    entry.expiresAt = Date.now() + TTL_MS;
    return { ...entry.game };
  }

  /** Drops the copies browsed least recently past the caps. */
  private makeRoom(memberId: string): void {
    const byLastUse = [...this.entries].sort(
      ([, a], [, b]) => a.expiresAt - b.expiresAt
    );
    const own = byLastUse.filter(([, entry]) => entry.memberId === memberId);
    const ownExcess = Math.max(0, own.length - MAX_PER_MEMBER + 1);
    for (const [id] of own.slice(0, ownExcess)) this.entries.delete(id);
    for (const [id] of byLastUse) {
      if (this.entries.size < MAX_SNAPSHOTS) break;
      this.entries.delete(id);
    }
  }

  private prune(): void {
    const now = Date.now();
    for (const [id, entry] of this.entries) {
      if (entry.expiresAt <= now) this.entries.delete(id);
    }
  }
}

export default declareService(new LiveSnapshotStore());
