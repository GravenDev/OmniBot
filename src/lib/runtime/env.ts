// The only file of src/ that reads process.env (node/no-process-env in
// .oxlintrc.json): every variable the bot uses is named here, so the check
// below cannot miss one the code reads.

/**
 * Whether the bot is running in development mode.
 *
 * Enabled when `NODE_ENV` is set to `development` (see the `dev` npm script).
 * Production runs (`start`) leave it unset, so dev-only features stay off.
 */
export function isDevMode(): boolean {
  return process.env["NODE_ENV"] === "development";
}

/**
 * In development, the guild where core commands are registered instantly
 * (instead of globally, which can take ~1h to propagate). Validated as required
 * at startup in dev mode (see checkEnvironment).
 */
export function devGuildId(): string | undefined {
  return process.env["DEV_GUILD_ID"];
}

/**
 * Optional push URL of an Uptime Kuma monitor, when it is a valid http(s) URL.
 * Unset, empty or invalid: the bot runs without monitoring (an invalid one is
 * reported at startup, see checkEnvironment). Secret, since its
 * token is enough to report a status: never log it.
 */
export function uptimeKumaPushUrl(): URL | undefined {
  const raw = process.env["UPTIME_KUMA_PUSH_URL"];
  if (!raw) {
    return undefined;
  }
  try {
    const url = new URL(raw);
    return url.protocol === "http:" || url.protocol === "https:"
      ? url
      : undefined;
  } catch {
    return undefined;
  }
}

/** The bot's token, from the Discord Developer Portal. Secret. */
export function discordToken(): string | undefined {
  return process.env["DISCORD_TOKEN"];
}

/** The PostgreSQL connection string. Secret: it holds the password. */
export function databaseUrl(): string | undefined {
  return process.env["DATABASE_URL"];
}

/** LOG_LEVEL as set, checked by the logger, which falls back on a default. */
export function logLevelSetting(): string | undefined {
  return process.env["LOG_LEVEL"];
}

/** The variables the bot cannot start without; dev mode adds its guild. */
export function requiredEnvVars(): string[] {
  return [
    "DISCORD_TOKEN",
    "DATABASE_URL",
    ...(isDevMode() ? ["DEV_GUILD_ID"] : []),
  ];
}

/**
 * Checks the environment before the bot connects to anything. False when a
 * required variable is unset or empty, all of them named in one message, so
 * that one start shows what to fix. An optional one that is set but invalid
 * does not stop the bot, which runs without the feature: it is only reported.
 * Values are never logged, most of them being secrets.
 */
export function checkEnvironment(log: {
  fatal: (message: string) => void;
  warn: (message: string) => void;
}): boolean {
  const missing = requiredEnvVars().filter((name) => !process.env[name]);
  if (missing.length > 0) {
    log.fatal(
      `Missing required environment variables, exiting | variables = ${missing.join(", ")}`
    );
    return false;
  }
  if (process.env["UPTIME_KUMA_PUSH_URL"] && !uptimeKumaPushUrl()) {
    log.warn(
      "UPTIME_KUMA_PUSH_URL is not an http(s) URL: the bot runs without Uptime Kuma monitoring"
    );
  }
  return true;
}
