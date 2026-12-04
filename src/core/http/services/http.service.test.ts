import { afterEach, describe, expect, it, vi } from "vitest";
import httpService from "./http.service.js";

describe("HttpService", () => {
  const originalEnv = { ...process.env };

  afterEach(async () => {
    await httpService.stop();
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it("returns null callbackUrl when PUBLIC_URL is unset", () => {
    delete process.env["PUBLIC_URL"];
    expect(httpService.callbackUrl("/oauth/chess/lichess/callback")).toBeNull();
  });

  it("builds callback URLs without double slashes when PUBLIC_URL is set", () => {
    process.env["PUBLIC_URL"] = "https://bot.example.com/";
    process.env["HTTP_PORT"] = "3000";
    expect(httpService.callbackUrl("/oauth/chess/lichess/callback")).toBe(
      "https://bot.example.com/oauth/chess/lichess/callback"
    );
  });

  it("serves registered GET routes and rejects unknown paths", async () => {
    process.env["PUBLIC_URL"] = "http://127.0.0.1";
    process.env["HTTP_PORT"] = "3000";

    const unregister = httpService.registerRoute("/hello", ({ url }) => ({
      status: 200,
      contentType: "text/plain; charset=utf-8",
      body: `hi ${url.searchParams.get("name") ?? ""}`,
    }));

    await httpService.start(0);
    const port = httpService.boundPort();
    expect(port).toBeTypeOf("number");
    try {
      const ok = await fetch(`http://127.0.0.1:${port}/hello?name=chess`);
      expect(ok.status).toBe(200);
      expect(await ok.text()).toBe("hi chess");

      const missing = await fetch(`http://127.0.0.1:${port}/missing`);
      expect(missing.status).toBe(404);

      const post = await fetch(`http://127.0.0.1:${port}/hello`, {
        method: "POST",
      });
      expect(post.status).toBe(405);
      expect(post.headers.get("allow")).toBe("GET");
    } finally {
      unregister();
    }
  });
});
