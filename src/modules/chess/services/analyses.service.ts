import { declareService, type Service } from "#lib/module/service.js";
import {
  isAnalysable,
  type ChessSession,
  type GameAnalysis,
} from "#modules/chess/types.js";
import engines, {
  AnalysisBusyError,
  AnalysisQueueFullError,
} from "./engines.service.js";
import store from "./session.service.js";

/** Stockfish and the rating rules only know standard chess. */
export class VariantNotAnalysedError extends Error {
  constructor(readonly variant: string) {
    super(`A ${variant} game cannot be analysed`);
    this.name = "VariantNotAnalysedError";
  }
}

/** The message key explaining why an analysis did not complete. */
export function analysisErrorKey(error: unknown): string {
  if (error instanceof VariantNotAnalysedError) return "error.variant";
  if (error instanceof AnalysisBusyError) return "error.busy";
  if (error instanceof AnalysisQueueFullError) return "error.queueFull";
  return "error.analysis";
}

/** A session's analysis: run once, joined by a second press meanwhile. */
class AnalysesService implements Service {
  async run(session: ChessSession): Promise<GameAnalysis> {
    if (!session.parsed) throw new Error("No parsed game to analyse");
    if (session.analysis) return session.analysis;
    // A second press while the engine is running joins the same promise instead
    // of spawning another Stockfish process for the same game.
    if (session.pendingAnalysis) return session.pendingAnalysis.promise;
    const parsed = session.parsed;
    if (!isAnalysable(parsed)) {
      throw new VariantNotAnalysedError(parsed.variant);
    }
    // Throws at once when the member or the queue is busy.
    const pending = engines.analyse(session.ownerId, parsed);
    session.pendingAnalysis = { promise: pending };
    try {
      const analysis = await pending;
      // Kept on the session in hand too: one evicted or expired meanwhile is
      // gone from the store, yet the member who waited still gets the result.
      session.analysis = analysis;
      store.setAnalysis(session.id, analysis);
      return analysis;
    } finally {
      delete session.pendingAnalysis;
    }
  }
}

export default declareService(new AnalysesService());
