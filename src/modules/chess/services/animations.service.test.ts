import { describe, expect, it, vi } from "vitest";

const encode = vi.hoisted(() => vi.fn());
vi.mock("#modules/chess/rendering/animate.js", () => ({
  renderAnimatedBoard: encode,
}));

const { default: animations } = await import("./animations.service.js");

describe("animations", () => {
  it("encodes one animation at a time and refuses a fifth while four are taken", async () => {
    let release!: () => void;
    let running = 0;
    let most = 0;
    encode.mockImplementation(async () => {
      running += 1;
      most = Math.max(most, running);
      await new Promise<void>((resolve) => (release = resolve));
      running -= 1;
      return Buffer.from("webp");
    });
    const game = {} as never;

    const queued = Array.from({ length: 4 }, () =>
      animations.render(game, undefined, false)
    );
    await expect(animations.render(game, undefined, false)).rejects.toThrow(
      "Animation queue is full"
    );
    for (let done = 0; done < 4; done += 1) {
      await vi.waitFor(() => expect(running).toBe(1));
      release();
      await queued[done];
    }
    expect(most).toBe(1);
  });

  it("marks a session busy while its animation is made", () => {
    expect(animations.isMaking("s1")).toBe(false);
    animations.start("s1");
    expect(animations.isMaking("s1")).toBe(true);
    animations.finish("s1");
    expect(animations.isMaking("s1")).toBe(false);
  });
});
