import { ChannelType } from "discord.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const schedule = vi.hoisted(() => vi.fn());
vi.mock("#modules/thread-creator/services/thread-creator.service.js", () => ({
  default: { scheduleThreadForMessage: schedule },
}));

const { default: listener } = await import("./message-create.listener.js");

function message(overrides: Record<string, unknown> = {}) {
  return {
    author: { bot: false },
    system: false,
    guild: { id: "g1" },
    channel: { type: ChannelType.GuildText, isThread: () => false },
    ...overrides,
  } as never;
}

describe("thread-creator message listener", () => {
  beforeEach(() => {
    schedule.mockClear();
  });

  it("schedules a thread for a member's message", async () => {
    await listener.execute(message(), {} as never);

    expect(schedule).toHaveBeenCalledOnce();
  });

  it("ignores Discord's system messages, such as a pin or a boost", async () => {
    await listener.execute(message({ system: true }), {} as never);

    expect(schedule).not.toHaveBeenCalled();
  });
});
