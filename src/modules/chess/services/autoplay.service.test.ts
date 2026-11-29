import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { silenceLogs } from "#lib/testing.js";
import autoplay, {
  AUTOPLAY_STEP_MS,
  type AutoplayRun,
} from "./autoplay.service.js";

silenceLogs();

/** A first draw that lands at once, with a game left to play. */
const drawNothing = async () => true;

function run(overrides: Partial<AutoplayRun> = {}): AutoplayRun {
  return {
    memberId: "member",
    guildId: "guild",
    sessionId: "session",
    deadline: Date.now() + 14 * 60_000,
    advance: vi.fn(async () => true),
    settle: vi.fn(async () => undefined),
    ...overrides,
  };
}

describe("chess autoplay service", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(async () => {
    await autoplay.exclusive("session", async () => undefined);
    await autoplay.exclusive("other-session", async () => undefined);
    vi.useRealTimers();
  });

  it("advances one ply every 5 seconds", async () => {
    const current = run();
    void autoplay.start(current, drawNothing);

    expect(current.advance).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(AUTOPLAY_STEP_MS);
    expect(current.advance).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(AUTOPLAY_STEP_MS * 2);
    expect(current.advance).toHaveBeenCalledTimes(3);
    expect(AUTOPLAY_STEP_MS).toBe(5_000);
  });

  it("draws its first ply after the board's edit in flight, then plays on", async () => {
    let finish: () => void = () => undefined;
    const drawn: string[] = [];
    const inFlight = autoplay.exclusive("session", async () => {
      await new Promise<void>((resolve) => (finish = resolve));
      drawn.push("button");
    });
    const current = run({
      advance: vi.fn(async () => {
        drawn.push("ply");
        return true;
      }),
    });

    const first = autoplay.start(current, async () => {
      drawn.push("first");
      return true;
    });
    await vi.advanceTimersByTimeAsync(AUTOPLAY_STEP_MS);
    expect(drawn).toEqual([]);
    finish();
    await inFlight;
    await first;
    await vi.advanceTimersByTimeAsync(AUTOPLAY_STEP_MS);

    expect(drawn).toEqual(["button", "first", "ply"]);
  });

  it("shows the first ply 5 seconds before the next, however slow its draw", async () => {
    const current = run();
    void autoplay.start(current, async () => {
      await new Promise((resolve) => setTimeout(resolve, 3_000));
      return true;
    });

    await vi.advanceTimersByTimeAsync(AUTOPLAY_STEP_MS);
    expect(current.advance).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(current.advance).toHaveBeenCalledTimes(1);
  });

  it("does not play when its first turn finds nothing to play", async () => {
    const current = run();

    await autoplay.start(current, async () => false);
    await vi.advanceTimersByTimeAsync(AUTOPLAY_STEP_MS * 3);

    expect(current.advance).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not play when its first draw failed", async () => {
    const current = run();

    await expect(
      autoplay.start(current, async () => {
        throw new Error("Unknown interaction");
      })
    ).rejects.toThrow("Unknown interaction");
    await vi.advanceTimersByTimeAsync(AUTOPLAY_STEP_MS * 3);

    expect(current.advance).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("ends once the game has no ply left", async () => {
    const current = run({ advance: vi.fn(async () => false) });
    void autoplay.start(current, drawNothing);

    await vi.advanceTimersByTimeAsync(AUTOPLAY_STEP_MS * 3);

    expect(current.advance).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    expect(current.settle).not.toHaveBeenCalled();
  });

  it("stops for a redraw the member asked, without redrawing itself", async () => {
    const current = run();
    void autoplay.start(current, drawNothing);

    await autoplay.exclusive("session", async () => undefined);
    await vi.advanceTimersByTimeAsync(AUTOPLAY_STEP_MS * 3);

    expect(current.advance).not.toHaveBeenCalled();
    expect(current.settle).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("tells a ply drawn while it stopped that it no longer plays", async () => {
    let still: boolean | undefined;
    const current = run({
      advance: vi.fn(async (current: () => boolean) => {
        void autoplay.exclusive("session", async () => undefined);
        still = current();
        return true;
      }),
    });
    void autoplay.start(current, drawNothing);

    await vi.advanceTimersByTimeAsync(AUTOPLAY_STEP_MS * 3);

    expect(still).toBe(false);
    expect(current.advance).toHaveBeenCalledTimes(1);
  });

  it("redraws the board after the ply being drawn, and plays no further", async () => {
    let finish: () => void = () => undefined;
    const drawn: string[] = [];
    const current = run({
      advance: vi.fn(async () => {
        await new Promise<void>((resolve) => (finish = resolve));
        drawn.push("ply");
        return true;
      }),
    });
    void autoplay.start(current, drawNothing);
    await vi.advanceTimersByTimeAsync(AUTOPLAY_STEP_MS);

    const redraw = autoplay.exclusive("session", async () => {
      drawn.push("button");
      return "done";
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(drawn).toEqual([]);
    finish();

    expect(await redraw).toBe("done");
    expect(drawn).toEqual(["ply", "button"]);
    await vi.advanceTimersByTimeAsync(AUTOPLAY_STEP_MS * 3);
    expect(current.advance).toHaveBeenCalledTimes(1);
  });

  it("gives the play button back when the redraw that stopped it failed", async () => {
    const current = run();
    void autoplay.start(current, drawNothing);

    await expect(
      autoplay.exclusive("session", async () => {
        throw new Error("Unknown interaction");
      })
    ).rejects.toThrow("Unknown interaction");
    await vi.advanceTimersByTimeAsync(0);

    expect(current.settle).toHaveBeenCalledTimes(1);
  });

  it("leaves a board playing again alone when a failed redraw stopped its previous run", async () => {
    const stopped = run();
    void autoplay.start(stopped, drawNothing);
    let fail: () => void = () => undefined;
    const failing = autoplay.exclusive(
      "session",
      () =>
        new Promise<void>(
          (_resolve, reject) => (fail = () => reject(new Error("refused")))
        )
    );
    void autoplay.start(run(), drawNothing);
    await vi.advanceTimersByTimeAsync(0);
    fail();

    await expect(failing).rejects.toThrow("refused");
    await vi.advanceTimersByTimeAsync(0);

    expect(stopped.settle).not.toHaveBeenCalled();
  });

  it("redraws nothing when a failed redraw had no autoplay to stop", async () => {
    const elsewhere = run({ sessionId: "other-session" });
    void autoplay.start(elsewhere, drawNothing);

    await expect(
      autoplay.exclusive("session", async () => {
        throw new Error("refused");
      })
    ).rejects.toThrow("refused");
    await vi.advanceTimersByTimeAsync(0);

    expect(elsewhere.settle).not.toHaveBeenCalled();
  });

  it("is not held back by another board's edit", async () => {
    let finish: () => void = () => undefined;
    const current = run();
    void autoplay.start(current, drawNothing);
    const slow = autoplay.exclusive(
      "other-session",
      () => new Promise<void>((resolve) => (finish = resolve))
    );
    await vi.advanceTimersByTimeAsync(AUTOPLAY_STEP_MS);
    expect(current.advance).toHaveBeenCalledTimes(1);
    finish();
    await slow;
  });

  it("keeps one autoplay per member, settling the previous one", async () => {
    const first = run();
    const second = run({ sessionId: "other-session" });
    void autoplay.start(first, drawNothing);
    void autoplay.start(second, drawNothing);

    await vi.advanceTimersByTimeAsync(AUTOPLAY_STEP_MS);
    expect(first.settle).toHaveBeenCalledTimes(1);
    expect(first.advance).not.toHaveBeenCalled();
    expect(second.advance).toHaveBeenCalledTimes(1);
  });

  it("settles the previous board after its ply in flight", async () => {
    let finish: () => void = () => undefined;
    const drawn: string[] = [];
    const first = run({
      advance: vi.fn(async () => {
        await new Promise<void>((resolve) => (finish = resolve));
        drawn.push("ply");
        return true;
      }),
      settle: vi.fn(async () => {
        drawn.push("settled");
      }),
    });
    void autoplay.start(first, drawNothing);
    await vi.advanceTimersByTimeAsync(AUTOPLAY_STEP_MS);

    void autoplay.start(run({ sessionId: "other-session" }), drawNothing);
    await vi.advanceTimersByTimeAsync(0);
    expect(drawn).toEqual([]);
    finish();
    await vi.advanceTimersByTimeAsync(0);

    expect(drawn).toEqual(["ply", "settled"]);
  });

  it("does not settle the board it starts playing again", async () => {
    const first = run();
    void autoplay.start(first, drawNothing);
    void autoplay.start(run(), drawNothing);
    await vi.advanceTimersByTimeAsync(0);

    expect(first.settle).not.toHaveBeenCalled();
  });

  it("gives the play button back when playing the same board again could not draw", async () => {
    const previous = run();
    void autoplay.start(previous, drawNothing);

    await expect(
      autoplay.start(run(), async () => {
        throw new Error("Unknown interaction");
      })
    ).rejects.toThrow("Unknown interaction");
    await vi.advanceTimersByTimeAsync(0);

    expect(previous.settle).toHaveBeenCalledTimes(1);
  });

  it("lets another member play at the same time", async () => {
    const first = run();
    const second = run({ memberId: "someone", sessionId: "other-session" });
    void autoplay.start(first, drawNothing);
    void autoplay.start(second, drawNothing);

    await vi.advanceTimersByTimeAsync(AUTOPLAY_STEP_MS);

    expect(first.settle).not.toHaveBeenCalled();
    expect(first.advance).toHaveBeenCalledTimes(1);
    expect(second.advance).toHaveBeenCalledTimes(1);
  });

  it("stops before the interaction token runs out, leaving the last ply drawn", async () => {
    const current = run({ deadline: Date.now() + AUTOPLAY_STEP_MS * 2 + 1 });
    void autoplay.start(current, drawNothing);

    await vi.advanceTimersByTimeAsync(AUTOPLAY_STEP_MS * 5);

    expect(current.advance).toHaveBeenCalledTimes(2);
    expect(current.settle).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops after a failed edit, without retrying", async () => {
    const current = run({
      advance: vi.fn(async () => {
        throw new Error("Unknown Webhook");
      }),
    });
    void autoplay.start(current, drawNothing);

    await vi.advanceTimersByTimeAsync(AUTOPLAY_STEP_MS * 3);

    expect(current.advance).toHaveBeenCalledTimes(1);
    expect(current.settle).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("swallows a failed final redraw", async () => {
    const current = run({
      deadline: Date.now(),
      settle: vi.fn(async () => {
        throw new Error("Unknown Webhook");
      }),
    });
    void autoplay.start(current, drawNothing);

    await vi.advanceTimersByTimeAsync(AUTOPLAY_STEP_MS);

    expect(current.settle).toHaveBeenCalledTimes(1);
    expect(current.advance).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not keep the bot alive to play the next ply", async () => {
    const setTimer = vi.spyOn(globalThis, "setTimeout");
    await autoplay.start(run(), drawNothing);

    const timer = setTimer.mock.results[0]!.value as NodeJS.Timeout;
    expect(timer.hasRef()).toBe(false);
    setTimer.mockRestore();
  });

  it("leaves no timer behind once stopped", async () => {
    void autoplay.start(run(), drawNothing);
    await autoplay.exclusive("session", async () => undefined);

    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops the guild's autoplays when the module is disabled there", async () => {
    const here = run();
    const elsewhere = run({
      memberId: "someone",
      guildId: "other-guild",
      sessionId: "other-session",
    });
    void autoplay.start(here, drawNothing);
    void autoplay.start(elsewhere, drawNothing);

    autoplay.stopGuild("guild");
    await vi.advanceTimersByTimeAsync(AUTOPLAY_STEP_MS);

    expect(here.advance).not.toHaveBeenCalled();
    expect(elsewhere.advance).toHaveBeenCalledTimes(1);
    // The stopped board gets its play button back; the other plays on.
    expect(here.settle).toHaveBeenCalledTimes(1);
    expect(elsewhere.settle).not.toHaveBeenCalled();
  });
});
