import {
  CategoryChannel,
  type Channel,
  type ChannelType,
  type Guild,
  type GuildEmoji,
  Role,
  type User,
} from "discord.js";
import {
  CUSTOM_EMOJI_SOURCE,
  emojiFromShortcode,
  expandShortcodes,
} from "#lib/text/emoji-shortcodes.js";
import { createT, type TFunction } from "#lib/text/i18n.js";
import { formatDuration, parseDuration } from "#lib/time/duration.js";
import type { Module } from "./module.js";

function ucfirst(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export enum ConfigType {
  STRING = "STRING",
  NUMBER = "NUMBER",
  BOOLEAN = "BOOLEAN",
  USER = "USER",
  CATEGORY = "CATEGORY",
  CHANNEL = "CHANNEL",
  ROLE = "ROLE",
  ENUM = "ENUM",
  DURATION = "DURATION",
  EMOJI = "EMOJI",
  CHANNEL_RECORDS = "CHANNEL_RECORDS",
}

const CUSTOM_EMOJI = new RegExp(`^${CUSTOM_EMOJI_SOURCE}$`);
const EMOJI_CODEPOINT = /\p{Extended_Pictographic}|\p{Regional_Indicator}|⃣/u;

export function isEmoji(value: string): boolean {
  if (CUSTOM_EMOJI.test(value)) {
    return true;
  }
  const graphemes = [
    ...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(
      value
    ),
  ];
  return graphemes.length === 1 && EMOJI_CODEPOINT.test(value);
}

/** The fields of a guild emoji needed to resolve it from user input. */
export interface GuildEmojiLike {
  id: string;
  name: string | null;
  animated: boolean | null;
}

/** Formats a guild emoji the way Discord writes it in a message. */
function formatGuildEmoji(emoji: GuildEmojiLike): string {
  return `<${emoji.animated ? "a" : ""}:${emoji.name}:${emoji.id}>`;
}

const EMOJI_NAME = /^:?(\w{2,32}):?$/;
const SHORTCODE = /^:?([\w+-]+):?$/;

/**
 * Turns what an admin typed into a stored emoji value, or `null` when it is not
 * one. A modal text input has no emoji picker and Discord does not rewrite
 * `:name:` there, so a bare or colon-wrapped name is looked up among the
 * guild's emojis (an exact match first, then a case-insensitive one as long as
 * it is unambiguous), then as the Discord-style shortcode of a Unicode emoji
 * (`smile`, `:thumbsup:`).
 */
export function resolveEmoji(
  value: string,
  guildEmojis: Iterable<GuildEmojiLike>
): string | null {
  if (isEmoji(value)) {
    return value;
  }
  const shortcode = value.match(SHORTCODE)?.[1];
  if (!shortcode) {
    return null;
  }
  const name = value.match(EMOJI_NAME)?.[1];
  if (name) {
    const emojis = [...guildEmojis];
    const exact = emojis.find((emoji) => emoji.name === name);
    if (exact) {
      return formatGuildEmoji(exact);
    }
    const loose = emojis.filter(
      (emoji) => emoji.name?.toLowerCase() === name.toLowerCase()
    );
    if (loose.length === 1) {
      return formatGuildEmoji(loose[0]!);
    }
  }
  return emojiFromShortcode(shortcode);
}

/**
 * The guild's emojis, fetched so that one added since startup is found: the
 * bot does not request the expressions intent, so its cache only reflects the
 * guild as the gateway delivered it.
 */
export async function fetchGuildEmojis(
  guild: Guild | null
): Promise<GuildEmoji[]> {
  if (!guild) {
    return [];
  }
  try {
    return [...(await guild.emojis.fetch()).values()];
  } catch {
    return [...guild.emojis.cache.values()];
  }
}

/**
 * Text typed in a modal, its emoji shortcodes turned into emojis as Discord's
 * message box would: a modal leaves them as typed. The guild's own emoji
 * names are kept; `guildEmojis` (a fetch, usually) is only called when the
 * text holds a shortcode.
 */
export async function expandTypedShortcodes(
  text: string,
  guildEmojis: () => Promise<Iterable<{ name: string | null }>>
): Promise<string> {
  if (expandShortcodes(text) === text) {
    return text;
  }
  const names = [...(await guildEmojis())].flatMap((emoji) =>
    emoji.name ? [emoji.name] : []
  );
  return expandShortcodes(text, names);
}

const VARIATION_SELECTOR = /️/g;

export function matchesEmoji(
  configured: string,
  emoji: { id: string | null; name: string | null }
): boolean {
  const custom = configured.match(/^<a?:\w+:(\d+)>$/);
  if (custom) {
    return emoji.id === custom[1];
  }
  return (
    emoji.id === null &&
    emoji.name !== null &&
    emoji.name.replace(VARIATION_SELECTOR, "") ===
      configured.replace(VARIATION_SELECTOR, "")
  );
}

export const ConfigValidator: Record<ConfigType, (value: string) => boolean> = {
  STRING: () => true,
  NUMBER: (value: string) =>
    value.trim() !== "" && Number.isFinite(Number(value)),
  BOOLEAN: (value: string) =>
    value.toLowerCase() === "true" || value.toLowerCase() === "false",
  // Entity values may be provided as a mention or as a raw snowflake id,
  // since select menus return bare ids.
  USER: (value: string) => /^(?:<@!?\d+>|\d+)$/.test(value),
  ROLE: (value: string) => /^(?:<@&\d+>|\d+)$/.test(value),
  CHANNEL: (value: string) => /^(?:<#\d+>|\d+)$/.test(value),
  CATEGORY: (value: string) => /^(?:<#\d+>|\d+)$/.test(value),
  // Membership against the field's declared `options` is enforced by the enum
  // handler (which has access to the entry); this generic predicate cannot.
  ENUM: () => true,
  DURATION: (value: string) => parseDuration(value) !== null,
  EMOJI: isEmoji,
  CHANNEL_RECORDS: () => false,
};

export function getConfigTypeName(
  type: ConfigType | ListOf<ConfigType>,
  t?: TFunction
): string {
  if (Array.isArray(type)) {
    const inner = configTypeNames[type[0]];
    return t
      ? t("type.listOf", {
          type: t("type." + inner, { defaultValue: ucfirst(inner) }),
        })
      : `List of ${inner}`;
  }

  const name = configTypeNames[type];
  return t ? t("type." + name, { defaultValue: ucfirst(name) }) : ucfirst(name);
}

export const configTypeNames: Record<ConfigType, string> = {
  STRING: "text",
  NUMBER: "number",
  BOOLEAN: "boolean",
  USER: "user",
  ROLE: "role",
  CHANNEL: "channel",
  CATEGORY: "category",
  ENUM: "choice",
  DURATION: "duration",
  EMOJI: "emoji",
  CHANNEL_RECORDS: "channelSettings",
};

export type ListOf<T extends ConfigType> = [T];

export interface TypeMap {
  [ConfigType.STRING]: string;
  [ConfigType.NUMBER]: number;
  [ConfigType.BOOLEAN]: boolean;
  [ConfigType.USER]: User;
  [ConfigType.ROLE]: Role;
  [ConfigType.CHANNEL]: Channel;
  [ConfigType.CATEGORY]: CategoryChannel;
  // Fallback when an enum entry declares no literal `options` (`as const`);
  // ConfigEntryValue narrows to the literal union when options are present.
  [ConfigType.ENUM]: string;
  [ConfigType.DURATION]: number;
  [ConfigType.EMOJI]: string;
  [ConfigType.CHANNEL_RECORDS]: ChannelRecord[];
}

export type ChannelRecord = {
  channelId: string;
  values: Record<string, string>;
};

export interface ChannelRecordField {
  name: string;
  type: ConfigType.STRING | ConfigType.EMOJI;
  multiline?: boolean;
  maxLength?: number;
}

export interface ChannelRecordOutcome {
  ok: boolean;
  message: string;
}

export interface ChannelRecordContext {
  t: TFunction;
  userId: string;
}

export interface ChannelRecordSource {
  list(guildId: string): Promise<ChannelRecord[]>;
  save(
    guild: Guild,
    record: ChannelRecord,
    context: ChannelRecordContext
  ): Promise<ChannelRecordOutcome>;
  remove(
    guild: Guild,
    channelId: string,
    context: ChannelRecordContext
  ): Promise<ChannelRecordOutcome>;
}

export interface ChannelRecordsConfigEntry {
  name: string;
  description: string;
  type: ConfigType.CHANNEL_RECORDS;
  channel: { name: string; channelTypes: readonly ChannelType[] };
  fields: Record<string, ChannelRecordField>;
  source: ChannelRecordSource;
  defaultValue?: never;
}

export function isChannelRecordsEntry(
  entry: ConfigEntry<ConfigType> | undefined
): entry is ChannelRecordsConfigEntry {
  return entry?.type === ConfigType.CHANNEL_RECORDS;
}

export type ResolveType<T extends ConfigType | ListOf<ConfigType>> =
  T extends ListOf<infer U>
    ? TypeMap[U][]
    : T extends ConfigType
      ? TypeMap[T]
      : never;

interface SimpleConfigEntry<T extends ConfigType> {
  name: string;
  description: string;
  type: T;
  defaultValue?: ResolveType<T>;
}

interface ListConfigEntry<T extends ConfigType> {
  name: string;
  description: string;
  type: ListOf<T>;
  defaultValue?: ResolveType<ListOf<T>>;
}

/**
 * Optional rendering hint for an enum's option values. `"language"` formats a
 * BCP-47 code (e.g. `en`, `fr`) as its language name in the viewer's locale via
 * `Intl.DisplayNames` — so `fr` shows as "Français" / "French". Without a hint
 * the raw option value is displayed.
 */
export type EnumDisplay = "language";

/**
 * Config entry whose value is one of a fixed set of string `options`, edited
 * through a single-choice select menu. Declare `options` `as const` to have
 * `config.get(...)` typed as the literal union of allowed values.
 */
export interface EnumConfigEntry<Values extends string = string> {
  name: string;
  description: string;
  type: ConfigType.ENUM;
  options: readonly Values[];
  defaultValue?: Values;
  display?: EnumDisplay;
}

/** List variant of {@link EnumConfigEntry}: any subset of `options` (multi-select). */
export interface EnumListConfigEntry<Values extends string = string> {
  name: string;
  description: string;
  type: ListOf<ConfigType.ENUM>;
  options: readonly Values[];
  defaultValue?: Values[];
  display?: EnumDisplay;
}

export interface DurationConfigEntry {
  name: string;
  description: string;
  type: ConfigType.DURATION;
  defaultValue?: number;
  max?: number;
}

export type ConfigEntry<T extends ConfigType> =
  // ENUM is excluded from the scalar/entity variants so a `type: ConfigType.ENUM`
  // entry can only satisfy the enum shapes below — which require `options`.
  // Without this, `{ type: ENUM }` would match SimpleConfigEntry and compile
  // without options, then fail at runtime building an empty select menu.
  | SimpleConfigEntry<
      Exclude<
        T,
        ConfigType.ENUM | ConfigType.DURATION | ConfigType.CHANNEL_RECORDS
      >
    >
  | ListConfigEntry<
      Exclude<
        T,
        ConfigType.ENUM | ConfigType.DURATION | ConfigType.CHANNEL_RECORDS
      >
    >
  | DurationConfigEntry
  | EnumConfigEntry
  | EnumListConfigEntry
  | ChannelRecordsConfigEntry;

export type ConfigSchema = Record<string, ConfigEntry<ConfigType>>;

/** Maximum entries Discord allows a select menu to return. */
export const MAX_SELECT_VALUES = 25;

/**
 * Whether a config entry is an enum (single or list) — i.e. one whose value is
 * drawn from a declared `options` set. Narrows to the option-carrying entry
 * shapes so callers can read `entry.options`.
 */
export function isEnumEntry(
  entry: ConfigEntry<ConfigType> | undefined
): entry is EnumConfigEntry | EnumListConfigEntry {
  if (!entry) return false;
  const base = Array.isArray(entry.type) ? entry.type[0] : entry.type;
  return base === ConfigType.ENUM;
}

/**
 * Display label for a single enum/scalar value in the viewer's `locale`.
 *
 * Honors an enum entry's {@link EnumDisplay} hint (e.g. a `language` enum shows
 * `fr` as "Français"); any value without an applicable hint is returned
 * stringified. Used for both the current-value readout and select-menu labels.
 */
export function formatConfigValue(
  entry: ConfigEntry<ConfigType>,
  value: unknown,
  locale: string
): string {
  if (isEnumEntry(entry) && entry.display === "language") {
    const name = new Intl.DisplayNames([locale], { type: "language" }).of(
      String(value)
    );
    if (name) {
      return ucfirst(name);
    }
  }
  if (entry.type === ConfigType.DURATION && typeof value === "number") {
    return formatDuration(value);
  }
  return String(value);
}

/**
 * Flag emojis for known `display: "language"` codes, shown as a select prefix.
 * There is no canonical language→flag mapping (English has no single flag — GB
 * is used here), so this is a small curated table; extend it when adding a
 * locale. Codes absent here simply get no emoji.
 */
const LANGUAGE_FLAGS: Record<string, string> = {
  en: "🇬🇧",
  fr: "🇫🇷",
};

/**
 * Optional emoji shown before an enum option in a select menu — currently the
 * flag for a `language` enum value. Returns undefined when none applies.
 */
export function configValueEmoji(
  entry: ConfigEntry<ConfigType>,
  value: unknown
): string | undefined {
  if (isEnumEntry(entry) && entry.display === "language") {
    return LANGUAGE_FLAGS[String(value)];
  }
  return undefined;
}

/**
 * Resolved value type of an entry, before factoring in default presence. Enum
 * entries narrow to the literal union of their `options`; everything else maps
 * through {@link ResolveType}.
 */
type ResolvedEntryValue<E extends ConfigEntry<ConfigType>> = E extends {
  type: ConfigType.ENUM;
  options: readonly (infer V)[];
}
  ? V
  : E extends { type: ListOf<ConfigType.ENUM>; options: readonly (infer V)[] }
    ? V[]
    : ResolveType<E["type"]>;

/**
 * Resolved type of a config entry's value.
 *
 * An entry declaring a `defaultValue` is always present, so its value is never
 * `undefined`. An entry without a default may be unset (`undefined`). `null` is
 * reserved for values cleared intentionally.
 */
export type ConfigEntryValue<E extends ConfigEntry<ConfigType>> = E extends {
  defaultValue: unknown;
}
  ? ResolvedEntryValue<E>
  : ResolvedEntryValue<E> | undefined;

export type ConfigData<TSchema extends ConfigSchema> = {
  [K in keyof TSchema]: ConfigEntryValue<TSchema[K]>;
};

export class ConfigProvider<TSchema extends ConfigSchema> {
  private module: Module<TSchema>;
  private readonly data: ConfigData<TSchema>;
  readonly t: TFunction;
  readonly locale: string;

  constructor(
    module: Module<TSchema>,
    data: ConfigData<TSchema>,
    locale: string
  ) {
    this.module = module;
    this.data = data;
    this.locale = locale;
    this.t = createT(locale, module.id);
  }

  get schema() {
    return this.module.config;
  }

  get<TKey extends keyof TSchema>(key: TKey): ConfigEntryValue<TSchema[TKey]> {
    const stored = this.data[key];
    // A stored value — including `null`, an intentional clear — wins. Only a
    // truly absent (`undefined`) entry falls back to the schema default.
    // Defaults are not persisted (see ConfigService), so an unconfigured entry
    // reaches this branch and is resolved fresh against the current locale.
    if (stored !== undefined) {
      const entry = this.module.config[key];
      if (
        entry?.type === ConfigType.DURATION &&
        entry.max !== undefined &&
        typeof stored === "number" &&
        stored > entry.max
      ) {
        return entry.max as ConfigEntryValue<TSchema[TKey]>;
      }
      return stored;
    }
    return this.resolveDefault(key);
  }

  /**
   * Whether `key` holds an explicitly stored value (including a `null` clear).
   * Its negation means the admin has not set the field: `get(key)` is serving a
   * default — or simply nothing, for a field without one. The UI flags such
   * values as "default" and a reset only ever touches set fields.
   */
  isSet<TKey extends keyof TSchema>(key: TKey): boolean {
    return this.data[key] !== undefined;
  }

  /**
   * The schema default for `key`, resolved against the active locale.
   *
   * Free-text string defaults are looked up as `config.<key>.default`, so a
   * module can translate them per locale; the schema's `defaultValue` is the
   * fallback when no translation matches. Every other type is returned verbatim
   * — enum defaults in particular are stored identifiers, never display text,
   * and must not be translated.
   */
  private resolveDefault<TKey extends keyof TSchema>(
    key: TKey
  ): ConfigEntryValue<TSchema[TKey]> {
    const entry = this.module.config[key];
    type Value = ConfigEntryValue<TSchema[TKey]>;
    if (!entry || entry.defaultValue === undefined) {
      return undefined as Value;
    }
    if (entry.type === ConfigType.STRING) {
      return this.t("config." + String(key) + ".default", {
        defaultValue: entry.defaultValue as string,
      }) as Value;
    }
    return entry.defaultValue as Value;
  }
}
