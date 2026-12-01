import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RateLimitedError } from "./site-requests.service.js";

const stream = vi.hoisted(() => vi.fn());

vi.mock("./site-requests.service.js", async (original) => ({
  ...(await original<object>()),
  default: { stream },
}));
vi.mock("#lib/runtime/logger.js", () => ({
  loggerMaker: () => ({ debug: vi.fn(), warn: vi.fn() }),
}));

const { default: streams, MAX_STREAMS } =
  await import("./lichess-streams.service.js");

/** A game stream the test writes lines to, closed by Lichess or by abort. */
function fakeStream(signal: AbortSignal) {
  let feed!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      feed = controller;
    },
  });
  signal.addEventListener("abort", () => {
    try {
      feed.error(new DOMException("aborted", "AbortError"));
    } catch {
      // Already closed.
    }
  });
  return {
    response: new Response(body),
    write: (line: string) =>
      feed.enqueue(new TextEncoder().encode(`${line}\n`)),
    end: () => feed.close(),
  };
}

let opened: {
  signal: AbortSignal;
  url: string;
  stream: ReturnType<typeof fakeStream>;
}[];

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-11-29T12:00:00Z") });
  opened = [];
  stream.mockReset();
  stream.mockImplementation(async (url: string, signal: AbortSignal) => {
    const fake = fakeStream(signal);
    opened.push({ signal, url, stream: fake });
    return fake.response;
  });
});

afterEach(() => {
  streams.closeAll();
  vi.useRealTimers();
});

const DESCRIPTION = '{"id":"I1hZ2msL","status":{"name":"started"}}';
const MOVE = '{"fen":"x","lm":"e2e4","wc":60,"bc":60}';

describe("Lichess game streams", () => {
  it("rings at each move, not at the description of the game it opens with", async () => {
    const ring = vi.fn();
    streams.ensure("watch", "I1hZ2msL", ring);
    await vi.advanceTimersByTimeAsync(0);
    expect(opened[0]!.url).toBe("https://lichess.org/api/stream/game/I1hZ2msL");
    expect(streams.has("watch")).toBe(true);

    opened[0]!.stream.write(DESCRIPTION);
    await vi.advanceTimersByTimeAsync(0);
    expect(ring).not.toHaveBeenCalled();

    opened[0]!.stream.write(MOVE);
    opened[0]!.stream.write(MOVE);
    await vi.advanceTimersByTimeAsync(0);
    expect(ring).toHaveBeenCalledTimes(2);
  });

  it("opens one stream per watch", async () => {
    streams.ensure("watch", "I1hZ2msL", vi.fn());
    streams.ensure("watch", "I1hZ2msL", vi.fn());
    await vi.advanceTimersByTimeAsync(0);
    expect(stream).toHaveBeenCalledTimes(1);
  });

  it("rings when Lichess closes the stream, then waits before reopening it", async () => {
    const ring = vi.fn();
    streams.ensure("watch", "I1hZ2msL", ring);
    await vi.advanceTimersByTimeAsync(0);
    opened[0]!.stream.write(DESCRIPTION);
    // The game ended, or the connection dropped: the export tells which.
    opened[0]!.stream.end();
    await vi.advanceTimersByTimeAsync(0);
    expect(ring).toHaveBeenCalledTimes(1);
    expect(streams.has("watch")).toBe(false);

    streams.ensure("watch", "I1hZ2msL", ring);
    expect(stream).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5_000);
    streams.ensure("watch", "I1hZ2msL", ring);
    expect(stream).toHaveBeenCalledTimes(2);
  });

  it("waits longer after each drop, and starts over once moves come through", async () => {
    const ring = vi.fn();
    const drop = async () => {
      streams.ensure("watch", "I1hZ2msL", ring);
      await vi.advanceTimersByTimeAsync(0);
      opened.at(-1)!.stream.end();
      await vi.advanceTimersByTimeAsync(0);
    };
    await drop();
    await vi.advanceTimersByTimeAsync(5_000);
    await drop();
    await vi.advanceTimersByTimeAsync(5_000);
    streams.ensure("watch", "I1hZ2msL", ring);
    expect(stream).toHaveBeenCalledTimes(2); // 10 s after a second drop
    await vi.advanceTimersByTimeAsync(5_000);
    streams.ensure("watch", "I1hZ2msL", ring);
    await vi.advanceTimersByTimeAsync(0);
    expect(stream).toHaveBeenCalledTimes(3);

    opened[2]!.stream.write(DESCRIPTION);
    opened[2]!.stream.write(MOVE);
    opened[2]!.stream.end();
    await vi.advanceTimersByTimeAsync(5_000);
    streams.ensure("watch", "I1hZ2msL", ring);
    expect(stream).toHaveBeenCalledTimes(4);
  });

  it("closes the connection of a watch it forgets, without ringing", async () => {
    const ring = vi.fn();
    streams.ensure("watch", "I1hZ2msL", ring);
    await vi.advanceTimersByTimeAsync(0);
    streams.close("watch");
    await vi.advanceTimersByTimeAsync(0);
    expect(opened[0]!.signal.aborted).toBe(true);
    expect(streams.has("watch")).toBe(false);
    expect(ring).not.toHaveBeenCalled();
  });

  it("aborts a stream still waiting for its turn when its watch is forgotten", async () => {
    let open!: (response: Response) => void;
    let signal!: AbortSignal;
    stream.mockImplementationOnce(
      (_url: string, given: AbortSignal) =>
        new Promise((resolve) => {
          signal = given;
          open = resolve;
        })
    );
    const ring = vi.fn();
    streams.ensure("watch", "I1hZ2msL", ring);
    streams.close("watch");
    expect(signal.aborted).toBe(true);
    const late = fakeStream(signal);
    open(late.response);
    await vi.advanceTimersByTimeAsync(0);
    expect(ring).not.toHaveBeenCalled();
    expect(streams.has("watch")).toBe(false);
  });

  it(`keeps at most ${MAX_STREAMS} streams open, below Lichess's 8 per address`, async () => {
    for (let i = 0; i <= MAX_STREAMS; i++)
      streams.ensure(`watch-${i}`, "g", vi.fn());
    await vi.advanceTimersByTimeAsync(0);
    expect(stream).toHaveBeenCalledTimes(MAX_STREAMS);
    expect(MAX_STREAMS).toBeLessThan(8);
    expect(streams.has(`watch-${MAX_STREAMS}`)).toBe(false);

    streams.close("watch-0");
    streams.ensure(`watch-${MAX_STREAMS}`, "g", vi.fn());
    expect(stream).toHaveBeenCalledTimes(MAX_STREAMS + 1);
  });

  it("closes every stream at once", async () => {
    streams.ensure("a", "g", vi.fn());
    streams.ensure("b", "g", vi.fn());
    await vi.advanceTimersByTimeAsync(0);
    streams.closeAll();
    expect(opened.every(({ signal }) => signal.aborted)).toBe(true);
    expect(streams.has("a") || streams.has("b")).toBe(false);
  });

  it("does not reopen a refused stream before the site's pause ends", async () => {
    stream.mockRejectedValueOnce(new RateLimitedError(60_000));
    const ring = vi.fn();
    streams.ensure("watch", "I1hZ2msL", ring);
    await vi.advanceTimersByTimeAsync(30_000);
    streams.ensure("watch", "I1hZ2msL", ring);
    expect(stream).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30_000);
    streams.ensure("watch", "I1hZ2msL", ring);
    expect(stream).toHaveBeenCalledTimes(2);
    // Never opened: the polls go on at their usual pace without a ring.
    expect(ring).not.toHaveBeenCalled();
  });

  it("waits longer after each 429 Lichess answers a stream, its pause at least", async () => {
    // Lichess refuses a 9th stream from one address: refused again and again,
    // the stream must not re-pause the whole site every minute.
    stream.mockRejectedValue(new RateLimitedError(1_000, true));
    const ring = vi.fn();
    const refused = async () => {
      streams.ensure("watch", "I1hZ2msL", ring);
      await vi.advanceTimersByTimeAsync(0);
    };
    await refused();
    await vi.advanceTimersByTimeAsync(5_000);
    await refused();
    expect(stream).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(5_000);
    streams.ensure("watch", "I1hZ2msL", ring);
    expect(stream).toHaveBeenCalledTimes(2); // 10 s after a second 429
    await vi.advanceTimersByTimeAsync(5_000);
    streams.ensure("watch", "I1hZ2msL", ring);
    expect(stream).toHaveBeenCalledTimes(3);
  });

  it("does not count the bot's own pause as a drop: it waits the pause only", async () => {
    stream.mockRejectedValueOnce(new RateLimitedError(1_000));
    const ring = vi.fn();
    streams.ensure("watch", "I1hZ2msL", ring);
    await vi.advanceTimersByTimeAsync(1_000);
    streams.ensure("watch", "I1hZ2msL", ring);
    await vi.advanceTimersByTimeAsync(0);
    expect(stream).toHaveBeenCalledTimes(2);

    // A first drop after the pause still waits 5 s, not the 10 s of a second.
    opened[0]!.stream.end();
    await vi.advanceTimersByTimeAsync(5_000);
    streams.ensure("watch", "I1hZ2msL", ring);
    expect(stream).toHaveBeenCalledTimes(3);
  });
});
