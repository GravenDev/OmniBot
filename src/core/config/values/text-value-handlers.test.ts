import { MessageFlags } from "discord.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { InteractionHandler } from "#lib/module/interaction.js";

// The four options /config edits through a one-field modal: what each modal
// shows, and how each answers once the admin submits it.

const mocks = vi.hoisted(() => ({
  module: {
    id: "birthday",
    config: { delay: { type: "DURATION", max: 3600 } },
  } as { id: string; config: Record<string, unknown> } | undefined,
  isConfigKey: true,
  saveConfigValue: vi.fn(async (..._args: unknown[]) => ["panel"]),
  replyWithCoreT: vi.fn(async () => {}),
}));
vi.mock("#core/config/config-edit.js", () => ({
  resolveConfigurableModule: () => mocks.module,
  saveConfigValue: mocks.saveConfigValue,
}));
vi.mock("#core/config/services/config.service.js", () => ({
  default: {
    isConfigKey: () => mocks.isConfigKey,
    getConfigForModuleIn: async () => ({
      t: (key: string, options?: Record<string, unknown>) =>
        options ? `${key} ${JSON.stringify(options)}` : key,
    }),
  },
}));
vi.mock("#core/core-t.js", () => ({ replyWithCoreT: mocks.replyWithCoreT }));
vi.mock("#lib/module/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("#lib/module/config.js")>()),
  fetchGuildEmojis: async () => [],
  resolveEmoji: (typed: string) => (typed === "🎉" ? "🎉" : null),
}));

const handlers = {
  duration: (await import("./duration.config-handler.js")).default,
  emoji: (await import("./emoji.config-handler.js")).default,
  number: (await import("./number.config-handler.js")).default,
  string: (await import("./string.config-handler.js")).default,
};

function configOf(values: Record<string, unknown>) {
  return {
    get: (key: string) => values[key],
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key} ${JSON.stringify(options)}` : key,
  };
}

/** The modal a handler shows to edit `key`, as Discord receives it. */
async function modalOf(
  name: keyof typeof handlers,
  key: string,
  values: Record<string, unknown>
) {
  const showModal = vi.fn(async (_modal: { toJSON(): unknown }) => {});
  const Handler = handlers[name];
  await new Handler().replyToEditRequest(
    { showModal } as never,
    mocks.module as never,
    configOf(values) as never,
    key,
    "panel"
  );
  return showModal.mock.calls[0]![0].toJSON();
}

/** The modal submit handler a value handler registers. */
async function submitHandlerOf(name: keyof typeof handlers) {
  const registered: InteractionHandler[] = [];
  const Handler = handlers[name];
  await new Handler().registerEditionInteractionHandlers({
    register: (handler: InteractionHandler) => registered.push(handler),
  } as never);
  return registered[0]!;
}

function submit(value: string, fromMessage = true) {
  return {
    guildId: "guild",
    guild: { id: "guild" },
    fields: { getTextInputValue: () => value },
    isFromMessage: () => fromMessage,
    reply: vi.fn(async (_options: unknown) => ({})),
    update: vi.fn(async (_options: unknown) => ({})),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.isConfigKey = true;
  mocks.module = {
    id: "birthday",
    config: { delay: { type: "DURATION", max: 3600 } },
  };
});

describe("the modal of each value type", () => {
  it("duration: the current value written as a duration, with a placeholder", async () => {
    expect(await modalOf("duration", "delay", { delay: 90 })).toEqual({
      custom_id: "set-config-duration-modal:birthday:delay",
      title: 'setConfig.title {"key":"delay"}',
      components: [
        {
          type: 1,
          components: [
            {
              type: 4,
              custom_id: "value",
              label: 'setConfig.label {"type":"type.duration"}',
              placeholder: "config.duration.placeholder",
              value: "1m30s",
              style: 1,
              required: true,
            },
          ],
        },
      ],
    });
  });

  it("emoji: the current emoji, with a placeholder", async () => {
    const modal = (await modalOf("emoji", "reaction", {
      reaction: "🎉",
    })) as { custom_id: string; components: { components: unknown[] }[] };
    expect(modal.custom_id).toBe("set-config-emoji-modal:birthday:reaction");
    expect(modal.components[0]!.components[0]).toEqual({
      type: 4,
      custom_id: "value",
      label: 'setConfig.label {"type":"type.emoji"}',
      placeholder: "config.emoji.placeholder",
      value: "🎉",
      style: 1,
      required: true,
    });
  });

  it("number: the current number, without placeholder", async () => {
    const modal = (await modalOf("number", "hour", { hour: 9 })) as {
      custom_id: string;
      title: string;
      components: { components: unknown[] }[];
    };
    expect(modal.custom_id).toBe("set-config-number-modal:birthday:hour");
    expect(modal.title).toBe('setConfig.title {"key":"hour"}');
    expect(modal.components[0]!.components[0]).toEqual({
      type: 4,
      custom_id: "value",
      label: 'setConfig.label {"type":"number"}',
      value: "9",
      style: 1,
      required: true,
    });
  });

  it("string: the current text, empty when unset", async () => {
    const modal = (await modalOf("string", "message", {})) as {
      custom_id: string;
      components: { components: unknown[] }[];
    };
    expect(modal.custom_id).toBe("set-string-config-modal:birthday:message");
    expect(modal.components[0]!.components[0]).toEqual({
      type: 4,
      custom_id: "value",
      label: 'setConfig.label {"type":"text"}',
      value: "",
      style: 1,
      required: true,
    });
  });
});

describe("submitting a value", () => {
  it.each([
    ["duration", "delay", "2m", 120],
    ["emoji", "reaction", "🎉", "🎉"],
    ["number", "hour", "9", 9],
    ["string", "message", "hello", "hello"],
  ] as const)(
    "%s: saves the value and redraws the panel in place",
    async (name, key, typed, saved) => {
      const handler = await submitHandlerOf(name);
      const interaction = submit(typed);
      await handler.execute(
        interaction as never,
        ["birthday", key],
        {} as never
      );
      expect(mocks.saveConfigValue).toHaveBeenCalledWith(
        mocks.module,
        "guild",
        key,
        saved
      );
      expect(interaction.update).toHaveBeenCalledWith({
        components: ["panel"],
        flags: MessageFlags.IsComponentsV2,
      });
    }
  );

  it("answers the admin alone when the modal did not come from the panel", async () => {
    const handler = await submitHandlerOf("number");
    const interaction = submit("9", false);
    await handler.execute(
      interaction as never,
      ["birthday", "hour"],
      {} as never
    );
    expect(interaction.reply).toHaveBeenCalledWith({
      components: ["panel"],
      flags: MessageFlags.Ephemeral + MessageFlags.IsComponentsV2,
    });
  });

  it.each([
    ["duration", "delay", "soon", "config.duration.invalid"],
    ["duration", "delay", "2h", "config.duration.tooLong"],
    ["emoji", "reaction", "nope", "config.emoji.invalid"],
    ["number", "hour", "nine", "config.number.invalid"],
  ] as const)(
    "%s: refuses %s without saving",
    async (name, key, typed, message) => {
      const handler = await submitHandlerOf(name);
      const interaction = submit(typed);
      await handler.execute(
        interaction as never,
        ["birthday", key],
        {} as never
      );
      expect(mocks.saveConfigValue).not.toHaveBeenCalled();
      const [options] = interaction.reply.mock.calls[0] as [
        { content: string; flags: number },
      ];
      expect(options.content).toContain(message);
      expect(options.flags).toBe(MessageFlags.Ephemeral);
    }
  );

  it.each(["duration", "emoji", "number", "string"] as const)(
    "%s: answers when the option is unknown",
    async (name) => {
      mocks.isConfigKey = false;
      const handler = await submitHandlerOf(name);
      const interaction = submit("x");
      await handler.execute(
        interaction as never,
        ["birthday", "nope"],
        {} as never
      );
      expect(mocks.saveConfigValue).not.toHaveBeenCalled();
      expect(mocks.replyWithCoreT).toHaveBeenCalledWith(
        interaction,
        "interaction.configOptionNotFound"
      );
    }
  );
});
