import { beforeAll, describe, expect, expectTypeOf, it } from "vitest";
import { addTranslations, initI18n } from "#lib/text/i18n.js";
import {
  ConfigProvider,
  ConfigType,
  ConfigValidator,
  configValueEmoji,
  formatConfigValue,
  getConfigTypeName,
  isEnumEntry,
  matchesEmoji,
  resolveEmoji,
  type ConfigData,
  type ConfigEntry,
  type ConfigSchema,
  expandTypedShortcodes,
} from "./config.js";
import type { Module } from "./module.js";

describe("ConfigValidator", () => {
  describe("STRING", () => {
    it("accepts any string, including empty", () => {
      expect(ConfigValidator.STRING("")).toBe(true);
      expect(ConfigValidator.STRING("hello")).toBe(true);
    });
  });

  describe("NUMBER", () => {
    it.each(["42", "3.14", "-7", "0", "  12 "])("accepts %j", (value) => {
      expect(ConfigValidator.NUMBER(value)).toBe(true);
    });

    it.each(["", "   ", "abc", "12abc", "Infinity", "NaN"])(
      "rejects %j",
      (value) => {
        expect(ConfigValidator.NUMBER(value)).toBe(false);
      }
    );
  });

  describe("BOOLEAN", () => {
    it.each(["true", "false", "TRUE", "False"])("accepts %j", (value) => {
      expect(ConfigValidator.BOOLEAN(value)).toBe(true);
    });

    it.each(["yes", "1", "", "truthy"])("rejects %j", (value) => {
      expect(ConfigValidator.BOOLEAN(value)).toBe(false);
    });
  });

  describe("USER", () => {
    it.each(["<@123>", "<@!123>", "123456789"])("accepts %j", (value) => {
      expect(ConfigValidator.USER(value)).toBe(true);
    });

    it.each(["<@&123>", "<#123>", "abc", "<@>"])("rejects %j", (value) => {
      expect(ConfigValidator.USER(value)).toBe(false);
    });
  });

  describe("ROLE", () => {
    it.each(["<@&123>", "123"])("accepts %j", (value) => {
      expect(ConfigValidator.ROLE(value)).toBe(true);
    });

    it.each(["<@123>", "<#123>", "abc"])("rejects %j", (value) => {
      expect(ConfigValidator.ROLE(value)).toBe(false);
    });
  });

  describe.each([ConfigType.CHANNEL, ConfigType.CATEGORY])("%s", (type) => {
    it.each(["<#123>", "123"])("accepts %j", (value) => {
      expect(ConfigValidator[type](value)).toBe(true);
    });

    it.each(["<@123>", "<@&123>", "abc"])("rejects %j", (value) => {
      expect(ConfigValidator[type](value)).toBe(false);
    });
  });

  describe("ENUM", () => {
    // Option membership is enforced by the enum handler, not this generic
    // predicate, so any string passes here.
    it.each(["anything", "", "élevé"])("accepts %j", (value) => {
      expect(ConfigValidator.ENUM(value)).toBe(true);
    });
  });

  describe("DURATION", () => {
    it.each(["30s", "4h", "1h30m", "3d"])("accepts %j", (value) => {
      expect(ConfigValidator.DURATION(value)).toBe(true);
    });

    it.each(["", "4", "0s", "4x", "-1h"])("rejects %j", (value) => {
      expect(ConfigValidator.DURATION(value)).toBe(false);
    });
  });

  describe("EMOJI", () => {
    it.each([
      "🚩",
      "⚠️",
      "👍🏽",
      "🇫🇷",
      "1️⃣",
      "🧑‍⚖️",
      "<:flag:123456789012345678>",
      "<a:dance:123456789012345678>",
    ])("accepts %j", (value) => {
      expect(ConfigValidator.EMOJI(value)).toBe(true);
    });

    it.each(["", "a", "flag", "🚩🚩", "🚩 ", ":flag:", "<:x:123>"])(
      "rejects %j",
      (value) => {
        expect(ConfigValidator.EMOJI(value)).toBe(false);
      }
    );
  });
});

describe("resolveEmoji", () => {
  const guildEmojis = [
    { id: "111111111111111111", name: "gdSignaler", animated: false },
    { id: "222222222222222222", name: "dance", animated: true },
    { id: "333333333333333333", name: "Flag", animated: false },
    { id: "444444444444444444", name: "FLAG", animated: false },
  ];

  it("keeps a unicode or fully written custom emoji as is", () => {
    expect(resolveEmoji("🚩", guildEmojis)).toBe("🚩");
    expect(resolveEmoji("<:xy:999999999999999999>", guildEmojis)).toBe(
      "<:xy:999999999999999999>"
    );
  });

  it.each([":gdSignaler:", "gdSignaler", ":gdsignaler:"])(
    "resolves %j to the guild emoji",
    (value) => {
      expect(resolveEmoji(value, guildEmojis)).toBe(
        "<:gdSignaler:111111111111111111>"
      );
    }
  );

  it("keeps the animated marker", () => {
    expect(resolveEmoji(":dance:", guildEmojis)).toBe(
      "<a:dance:222222222222222222>"
    );
  });

  it("prefers an exact match over case-insensitive ones", () => {
    expect(resolveEmoji(":FLAG:", guildEmojis)).toBe(
      "<:FLAG:444444444444444444>"
    );
  });

  it.each([
    ["smile", "😄"],
    [":smile:", "😄"],
    [":thumbsup:", "👍"],
    [":+1:", "👍"],
    [":-1:", "👎"],
    [":thumbsup_tone2:", "👍🏼"],
    [":flag_fr:", "🇫🇷"],
    [":slight_smile:", "🙂"],
    [":heart:", "❤️"],
    [":100:", "💯"],
    [":Smile:", "😄"],
  ])("resolves the shortcode %j to %s", (value, emoji) => {
    expect(resolveEmoji(value, guildEmojis)).toBe(emoji);
  });

  it("prefers a guild emoji named like a shortcode", () => {
    const smile = { id: "555555555555555555", name: "smile", animated: false };
    expect(resolveEmoji(":smile:", [smile])).toBe(
      "<:smile:555555555555555555>"
    );
  });

  it("prefers a guild emoji matching a shortcode up to case", () => {
    const fire = { id: "666666666666666666", name: "Fire", animated: false };
    expect(resolveEmoji("fire", [fire])).toBe("<:Fire:666666666666666666>");
  });

  it("falls back to the shortcode when guild emojis are ambiguous", () => {
    expect(resolveEmoji(":flag_fr:", guildEmojis)).toBe("🇫🇷");
  });

  it.each([":flag:", ":unknown:", "not an emoji", "", "::"])(
    "rejects %j",
    (value) => {
      expect(resolveEmoji(value, guildEmojis)).toBeNull();
    }
  );
});

describe("expandTypedShortcodes", () => {
  const star = { name: "Star" };

  it("keeps a shortcode a guild emoji bears, whatever its case", async () => {
    expect(
      await expandTypedShortcodes("Bravo :star: :tada:", async () => [star])
    ).toBe("Bravo :star: 🎉");
  });

  it("asks for the guild's emojis only when a shortcode was found", async () => {
    let asked = 0;
    const emojis = async () => {
      asked++;
      return [star];
    };
    await expandTypedShortcodes("Rendez-vous à 10:30:00, :pasunemoji:", emojis);
    expect(asked).toBe(0);
    await expandTypedShortcodes("Bravo :tada:", emojis);
    expect(asked).toBe(1);
  });
});

describe("matchesEmoji", () => {
  it("matches a unicode emoji with or without its variation selector", () => {
    expect(matchesEmoji("🚩", { id: null, name: "🚩" })).toBe(true);
    expect(matchesEmoji("⚠️", { id: null, name: "⚠" })).toBe(true);
    expect(matchesEmoji("🚩", { id: null, name: "👍" })).toBe(false);
  });

  it("matches a custom emoji by id only", () => {
    const custom = "<:report:123456789012345678>";
    expect(
      matchesEmoji(custom, { id: "123456789012345678", name: "renamed" })
    ).toBe(true);
    expect(matchesEmoji(custom, { id: "999", name: "report" })).toBe(false);
    expect(matchesEmoji("🚩", { id: "1", name: "🚩" })).toBe(false);
  });
});

describe("getConfigTypeName", () => {
  it("capitalizes a simple type name", () => {
    expect(getConfigTypeName(ConfigType.STRING)).toBe("Text");
    expect(getConfigTypeName(ConfigType.NUMBER)).toBe("Number");
    expect(getConfigTypeName(ConfigType.CATEGORY)).toBe("Category");
    expect(getConfigTypeName(ConfigType.ENUM)).toBe("Choice");
    expect(getConfigTypeName(ConfigType.DURATION)).toBe("Duration");
  });

  it("describes a list type", () => {
    expect(getConfigTypeName([ConfigType.ROLE])).toBe("List of role");
    expect(getConfigTypeName([ConfigType.ENUM])).toBe("List of choice");
  });
});

describe("ConfigProvider", () => {
  const schema = {
    greeting: {
      name: "Greeting",
      description: "A greeting",
      type: ConfigType.STRING,
    },
    count: {
      name: "Count",
      description: "A count",
      type: ConfigType.NUMBER,
      defaultValue: 5,
    },
    mode: {
      name: "Mode",
      description: "A fixed choice",
      type: ConfigType.ENUM,
      options: ["light", "dark"] as const,
      defaultValue: "light",
    },
    tags: {
      name: "Tags",
      description: "Several fixed choices",
      type: [ConfigType.ENUM],
      options: ["a", "b", "c"] as const,
    },
  } satisfies ConfigSchema;

  const module = { config: schema } as unknown as Module<typeof schema>;

  it("returns stored values by key", () => {
    const provider = new ConfigProvider(module, {
      greeting: "hi",
      count: 7,
      mode: "dark",
      tags: ["a", "c"],
    });

    expect(provider.get("greeting")).toBe("hi");
    expect(provider.get("count")).toBe(7);
    expect(provider.get("mode")).toBe("dark");
    expect(provider.get("tags")).toEqual(["a", "c"]);
  });

  it("caps a stored duration at the entry's maximum", () => {
    const capped = {
      delay: {
        name: "Delay",
        description: "A capped duration",
        type: ConfigType.DURATION,
        defaultValue: 60,
        max: 3600,
      },
    } satisfies ConfigSchema;
    const cappedModule = { config: capped } as unknown as Module<typeof capped>;

    expect(new ConfigProvider(cappedModule, { delay: 7200 }).get("delay")).toBe(
      3600
    );
    expect(new ConfigProvider(cappedModule, { delay: 1800 }).get("delay")).toBe(
      1800
    );
  });

  it("exposes the module schema", () => {
    const provider = new ConfigProvider(module, {
      greeting: "hi",
      count: 7,
      mode: "light",
    });

    expect(provider.schema).toBe(schema);
  });

  it("reads an unset field (no default) as undefined", () => {
    const provider = new ConfigProvider(module, {
      count: 5,
      mode: "light",
    } as ConfigData<typeof schema>);

    expect(provider.get("greeting")).toBeUndefined();
  });

  it("types values by the presence of a defaultValue", () => {
    const provider = new ConfigProvider(module, {
      greeting: "hi",
      count: 7,
      mode: "light",
    });

    // `count` declares a default → always present.
    expectTypeOf(provider.get("count")).toEqualTypeOf<number>();
    // `greeting` has no default → may be unset.
    expectTypeOf(provider.get("greeting")).toEqualTypeOf<string | undefined>();
  });

  it("types an enum value as the literal union of its options", () => {
    const provider = new ConfigProvider(module, {
      greeting: "hi",
      count: 7,
      mode: "light",
    });

    // `mode` has a default → always one of the literal options.
    expectTypeOf(provider.get("mode")).toEqualTypeOf<"light" | "dark">();
    // `tags` is an enum list with no default → array of options, or unset.
    expectTypeOf(provider.get("tags")).toEqualTypeOf<
      ("a" | "b" | "c")[] | undefined
    >();
  });
});

describe("ConfigProvider default resolution", () => {
  beforeAll(async () => {
    await initI18n();
    addTranslations("fr", "test-mod", {
      "config.note.default": "Bonjour",
    });
  });

  const schema = {
    note: {
      name: "Note",
      description: "A note",
      type: ConfigType.STRING,
      defaultValue: "Hello",
    },
    count: {
      name: "Count",
      description: "A count",
      type: ConfigType.NUMBER,
      defaultValue: 5,
    },
    mode: {
      name: "Mode",
      description: "A choice",
      type: ConfigType.ENUM,
      options: ["light", "dark"] as const,
      defaultValue: "light",
    },
    greeting: {
      name: "Greeting",
      description: "No default",
      type: ConfigType.STRING,
    },
  } satisfies ConfigSchema;

  const module = {
    id: "test-mod",
    config: schema,
  } as unknown as Module<typeof schema>;

  const empty = {} as ConfigData<typeof schema>;

  it("resolves an unset string default through the locale", () => {
    const provider = new ConfigProvider(module, empty, "fr");
    expect(provider.get("note")).toBe("Bonjour");
  });

  it("falls back to the schema default when no translation matches", () => {
    const provider = new ConfigProvider(module, empty, "en");
    expect(provider.get("note")).toBe("Hello");
  });

  it("returns non-string defaults verbatim (numbers, enums)", () => {
    const provider = new ConfigProvider(module, empty, "fr");
    expect(provider.get("count")).toBe(5);
    // Enum defaults are stored identifiers, never translated.
    expect(provider.get("mode")).toBe("light");
  });

  it("prefers a stored value over the default", () => {
    const provider = new ConfigProvider(
      module,
      { note: "stored" } as ConfigData<typeof schema>,
      "fr"
    );
    expect(provider.get("note")).toBe("stored");
  });

  it("returns undefined for an unset field without a default", () => {
    const provider = new ConfigProvider(module, empty, "fr");
    expect(provider.get("greeting")).toBeUndefined();
  });

  describe("isSet", () => {
    it("is false when nothing is stored (default in use)", () => {
      const provider = new ConfigProvider(module, empty, "fr");
      expect(provider.isSet("note")).toBe(false);
      expect(provider.isSet("greeting")).toBe(false);
    });

    it("is true for a stored value", () => {
      const provider = new ConfigProvider(
        module,
        { note: "x" } as ConfigData<typeof schema>,
        "fr"
      );
      expect(provider.isSet("note")).toBe(true);
    });

    it("is true for a cleared value (null counts as set)", () => {
      const provider = new ConfigProvider(
        module,
        { note: null } as unknown as ConfigData<typeof schema>,
        "fr"
      );
      expect(provider.isSet("note")).toBe(true);
    });
  });
});

describe("ConfigEntry enum typing", () => {
  it("requires `options` on an enum entry (regression for the missing-options hole)", () => {
    const valid: ConfigEntry<ConfigType> = {
      name: "x",
      description: "y",
      type: ConfigType.ENUM,
      options: ["a", "b"],
    };

    // @ts-expect-error — an ENUM entry without `options` must not type-check
    const invalid: ConfigEntry<ConfigType> = {
      name: "x",
      description: "y",
      type: ConfigType.ENUM,
    };

    expect(valid.type).toBe(ConfigType.ENUM);
    expect(invalid.type).toBe(ConfigType.ENUM);
  });
});

describe("formatConfigValue", () => {
  const langEntry: ConfigEntry<ConfigType> = {
    name: "Language",
    description: "",
    type: ConfigType.ENUM,
    options: ["en", "fr"],
    display: "language",
  };

  it("renders a language enum value as its name in the viewer locale", () => {
    expect(formatConfigValue(langEntry, "fr", "fr")).toBe("Français");
    expect(formatConfigValue(langEntry, "en", "fr")).toBe("Anglais");
    expect(formatConfigValue(langEntry, "fr", "en")).toBe("French");
    expect(formatConfigValue(langEntry, "en", "en")).toBe("English");
  });

  it("returns the raw value for an enum without a display hint", () => {
    const plain: ConfigEntry<ConfigType> = {
      name: "Mode",
      description: "",
      type: ConfigType.ENUM,
      options: ["a", "b"],
    };
    expect(formatConfigValue(plain, "a", "fr")).toBe("a");
  });

  it("renders a duration in seconds with the notation used to edit it", () => {
    const delay: ConfigEntry<ConfigType> = {
      name: "Delay",
      description: "",
      type: ConfigType.DURATION,
    };
    expect(formatConfigValue(delay, 4 * 3600, "fr")).toBe("4h");
    expect(formatConfigValue(delay, 5400, "en")).toBe("1h30m");
  });

  it("stringifies a non-enum value", () => {
    const str: ConfigEntry<ConfigType> = {
      name: "Note",
      description: "",
      type: ConfigType.STRING,
    };
    expect(formatConfigValue(str, "hello", "fr")).toBe("hello");
  });

  it("returns a flag emoji for a known language code", () => {
    expect(configValueEmoji(langEntry, "fr")).toBe("🇫🇷");
    expect(configValueEmoji(langEntry, "en")).toBe("🇬🇧");
  });

  it("returns no emoji for an unknown code or a plain enum", () => {
    expect(configValueEmoji(langEntry, "de")).toBeUndefined();
    const plain: ConfigEntry<ConfigType> = {
      name: "Mode",
      description: "",
      type: ConfigType.ENUM,
      options: ["a", "b"],
    };
    expect(configValueEmoji(plain, "a")).toBeUndefined();
  });
});

describe("isEnumEntry", () => {
  it("recognizes single and list enum entries", () => {
    expect(
      isEnumEntry({
        name: "m",
        description: "",
        type: ConfigType.ENUM,
        options: ["x"],
      })
    ).toBe(true);
    expect(
      isEnumEntry({
        name: "m",
        description: "",
        type: [ConfigType.ENUM],
        options: ["x"],
      })
    ).toBe(true);
  });

  it("rejects non-enum entries and undefined", () => {
    expect(
      isEnumEntry({ name: "s", description: "", type: ConfigType.STRING })
    ).toBe(false);
    expect(
      isEnumEntry({ name: "l", description: "", type: [ConfigType.ROLE] })
    ).toBe(false);
    expect(isEnumEntry(undefined)).toBe(false);
  });
});
