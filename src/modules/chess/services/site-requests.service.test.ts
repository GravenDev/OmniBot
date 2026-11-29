import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import requests, { RateLimitedError } from "./site-requests.service.js";

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function deferred() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("requests to a chess site", () => {
  it("sends one request at a time to the same site", async () => {
    const first = deferred();
    fetchMock
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(new Response("second"));

    const a = requests.text("https://lichess.org/api/one", {});
    const b = requests.text("https://lichess.org/api/two", {});
    await new Promise((resolve) => setTimeout(resolve, 5));
    // Lichess asks API clients for one request at a time.
    expect(fetchMock).toHaveBeenCalledTimes(1);

    first.resolve(new Response("first"));
    await expect(Promise.all([a, b])).resolves.toEqual(["first", "second"]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("pauses a whole site after a 429, for the time it asks", async () => {
    vi.useFakeTimers({ now: new Date("2026-11-26T12:00:00Z") });
    fetchMock.mockResolvedValueOnce(
      new Response("slow down", {
        status: 429,
        headers: { "Retry-After": "30" },
      })
    );

    const limited = requests.text("https://api.chess.com/pub/player/a", {});
    await expect(limited).rejects.toBeInstanceOf(RateLimitedError);
    await expect(limited).rejects.toMatchObject({
      retryAfterMs: 30_000,
      fromSite: true,
    });

    // www.chess.com is the same site: no request until the pause is over.
    await expect(
      requests.text("https://www.chess.com/callback/live/game/1", {})
    ).rejects.toMatchObject({ name: "RateLimitedError", fromSite: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    vi.setSystemTime(new Date("2026-11-26T12:00:31Z"));
    fetchMock.mockResolvedValueOnce(new Response("ok"));
    await expect(
      requests.text("https://www.chess.com/callback/live/game/1", {})
    ).resolves.toBe("ok");
  });

  it("waits a minute after a 429 that gives no delay", async () => {
    fetchMock.mockResolvedValueOnce(new Response("", { status: 429 }));
    await expect(
      requests.text("https://other-site.example/api", {})
    ).rejects.toMatchObject({ retryAfterMs: 60_000 });
  });

  it("asks for JSON and parses it", async () => {
    fetchMock.mockResolvedValueOnce(new Response('{"ok":true}'));
    await expect(requests.json("https://lichess.org/api/x")).resolves.toEqual({
      ok: true,
    });
    expect(fetchMock.mock.calls[0]![1]!.headers).toMatchObject({
      Accept: "application/json",
    });
  });

  it("asks past the sites' caches for a fresh read only", async () => {
    fetchMock.mockImplementation(async () => new Response("{}"));
    await requests.json("https://lichess.org/api/x", { fresh: true });
    await requests.text("https://lichess.org/api/y");
    expect(fetchMock.mock.calls[0]![0]).toMatch(
      /^https:\/\/lichess\.org\/api\/x\?v=\d+$/
    );
    expect(fetchMock.mock.calls[1]![0]).toBe("https://lichess.org/api/y");
  });

  it("releases the body of an answer it refuses", async () => {
    const refused = new Response("down", { status: 503 });
    fetchMock.mockResolvedValueOnce(refused);
    await expect(requests.text("https://lichess.org/api/z")).rejects.toThrow();
    // Unread, it would hold its connection until garbage collection.
    expect(refused.bodyUsed).toBe(true);
  });

  it("keeps the query of an address read fresh", async () => {
    fetchMock.mockImplementation(async () => new Response("{}"));
    await requests.text("https://lichess.org/api/x?max=50", { fresh: true });
    expect(fetchMock.mock.calls[0]![0]).toMatch(
      /^https:\/\/lichess\.org\/api\/x\?max=50&v=\d+$/
    );
  });

  it("opens a stream without holding the site's queue for its whole life", async () => {
    // A body that never ends, like a game stream between two moves.
    const endless = new Response(new ReadableStream({ start() {} }));
    fetchMock
      .mockResolvedValueOnce(endless)
      .mockResolvedValueOnce(new Response("export"));
    const controller = new AbortController();

    const stream = await requests.stream(
      "https://lichess.org/api/stream/game/abc",
      controller.signal
    );
    expect(stream).toBe(endless);
    await expect(
      requests.text("https://lichess.org/game/export/abc")
    ).resolves.toBe("export");
    const init = fetchMock.mock.calls[0]![1]!;
    expect(init.headers).toMatchObject({
      "User-Agent": expect.stringContaining("OmniBot"),
    });
    controller.abort();
    expect(init.signal!.aborted).toBe(true);
  });

  it("pauses the site when a stream is refused with a 429", async () => {
    vi.useFakeTimers({ now: new Date("2026-11-26T12:00:00Z") });
    const refused = new Response("too many streams", { status: 429 });
    fetchMock.mockResolvedValueOnce(refused);

    await expect(
      requests.stream(
        "https://lichess.org/api/stream/game/abc",
        new AbortController().signal
      )
    ).rejects.toMatchObject({ retryAfterMs: 60_000 });
    expect(refused.bodyUsed).toBe(true);
    await expect(
      requests.text("https://lichess.org/game/export/abc")
    ).rejects.toBeInstanceOf(RateLimitedError);
    vi.setSystemTime(new Date("2026-11-26T12:01:01Z"));
  });

  it("refuses a stream the site does not open", async () => {
    fetchMock.mockResolvedValueOnce(new Response("", { status: 404 }));
    await expect(
      requests.stream(
        "https://lichess.org/api/stream/game/gone",
        new AbortController().signal
      )
    ).rejects.toThrow(/404/);
  });
});
