import { randomUUID } from "node:crypto";
import { declareService, type Service } from "#lib/module/service.js";
import { KeyedQueue } from "#lib/runtime/keyed-queue.js";
import {
  type ChessSession,
  type ChessSide,
  type ChessSite,
  type GameAnalysis,
  type GameSummary,
  type ParsedGame,
} from "#modules/chess/types.js";

const SESSION_TTL_MS = 60 * 60 * 1000;
/** A member's older boards make room for new ones; their buttons say expired. */
const MAX_SESSIONS_PER_MEMBER = 20;
const MAX_SESSIONS = 2_000;

/** A list keeps the accounts it was fetched for; a board, its parsed game. */
export interface SessionContent {
  requestedPlayers?: Partial<Record<ChessSite, string>>;
  unavailableSites?: ChessSite[];
  parsed?: ParsedGame;
  flipped?: boolean;
}

class SessionService implements Service {
  private readonly sessions = new Map<string, ChessSession>();
  /**
   * By session: the edits of its board, one at a time. Each press edits
   * through its own interaction token, so Discord would not keep their order
   * otherwise, and an older view could land last.
   */
  private readonly edits = new KeyedQueue();

  /** Runs `task`, an edit of the board, once the edit in flight has landed. */
  queueEdit<T>(sessionId: string, task: () => Promise<T>): Promise<T> {
    return this.edits.run(sessionId, task);
  }

  create(
    ownerId: string,
    side: ChessSide,
    games: GameSummary[],
    {
      requestedPlayers,
      unavailableSites,
      parsed,
      flipped = false,
    }: SessionContent = {}
  ): ChessSession {
    const session: ChessSession = {
      id: randomUUID(),
      ownerId,
      view: "board",
      side,
      games,
      page: 1,
      ply: 0,
      flipped,
      revision: 0,
      expiresAt: Date.now() + SESSION_TTL_MS,
    };
    if (requestedPlayers) session.requestedPlayers = requestedPlayers;
    if (unavailableSites) session.unavailableSites = unavailableSites;
    if (parsed) session.parsed = parsed;
    this.makeRoom(ownerId);
    this.sessions.set(session.id, session);
    return session;
  }

  /**
   * Drops the sessions used least recently past the caps: a list a member
   * keeps picking from stays, the boards they opened and left go first.
   */
  private makeRoom(ownerId: string): void {
    const byLastUse = [...this.sessions.values()].sort(
      (a, b) => a.expiresAt - b.expiresAt
    );
    const own = byLastUse.filter((session) => session.ownerId === ownerId);
    const ownExcess = Math.max(0, own.length - MAX_SESSIONS_PER_MEMBER + 1);
    for (const session of own.slice(0, ownExcess)) {
      this.sessions.delete(session.id);
    }
    for (const session of byLastUse) {
      if (this.sessions.size < MAX_SESSIONS) break;
      this.sessions.delete(session.id);
    }
  }

  get(id: string): ChessSession | null {
    const session = this.sessions.get(id);
    if (!session) return null;
    if (session.expiresAt <= Date.now()) {
      this.sessions.delete(id);
      return null;
    }
    session.expiresAt = Date.now() + SESSION_TTL_MS;
    return session;
  }

  update(id: string, patch: Partial<ChessSession>): ChessSession | null {
    const session = this.get(id);
    if (!session) return null;
    Object.assign(session, patch);
    session.revision = (session.revision ?? 0) + 1;
    return session;
  }

  setAnalysis(id: string, analysis: GameAnalysis): ChessSession | null {
    const session = this.get(id);
    if (!session) return null;
    session.analysis = analysis;
    return session;
  }

  sweep(): number {
    const now = Date.now();
    let removed = 0;
    for (const [id, session] of this.sessions) {
      if (session.expiresAt <= now) {
        this.sessions.delete(id);
        removed++;
      }
    }
    return removed;
  }
}

export default declareService(new SessionService());
