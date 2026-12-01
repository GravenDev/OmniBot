import {
  type APIApplication,
  ApplicationFlags,
  ApplicationFlagsBitField,
  GatewayIntentBits,
  type Partials,
  REST,
  Routes,
} from "discord.js";
import type { UnavailableModule } from "#core/runtime.js";
import type { Module } from "#lib/module/module.js";
import { loggerMaker } from "#lib/runtime/logger.js";

const logger = loggerMaker("modules");

const FLAGS_TIMEOUT_MS = 5_000;

const GRANTING_FLAGS = new Map<GatewayIntentBits, ApplicationFlags[]>([
  [
    GatewayIntentBits.GuildMembers,
    [
      ApplicationFlags.GatewayGuildMembers,
      ApplicationFlags.GatewayGuildMembersLimited,
    ],
  ],
  [
    GatewayIntentBits.GuildPresences,
    [ApplicationFlags.GatewayPresence, ApplicationFlags.GatewayPresenceLimited],
  ],
  [
    GatewayIntentBits.MessageContent,
    [
      ApplicationFlags.GatewayMessageContent,
      ApplicationFlags.GatewayMessageContentLimited,
    ],
  ],
]);

// The names the Developer Portal shows, for messages meant for admins.
const PORTAL_NAMES = new Map<GatewayIntentBits, string>([
  [GatewayIntentBits.GuildMembers, "Server Members"],
  [GatewayIntentBits.GuildPresences, "Presence"],
  [GatewayIntentBits.MessageContent, "Message Content"],
]);

export async function fetchApplicationFlags(
  token: string | undefined
): Promise<number | null> {
  if (!token) return null;
  try {
    const application = (await new REST({
      timeout: FLAGS_TIMEOUT_MS,
      retries: 0,
      rejectOnRateLimit: () => true,
    })
      .setToken(token)
      .get(Routes.currentApplication())) as APIApplication;
    return application.flags ?? 0;
  } catch (err) {
    logger.warn(
      { err },
      "Could not read application flags, privileged intents are not checked"
    );
    return null;
  }
}

export function findMissingIntents(
  module: Pick<Module, "intents">,
  flags: number
): GatewayIntentBits[] {
  const granted = new ApplicationFlagsBitField(flags);
  return (module.intents ?? []).filter((intent) => {
    const granting = GRANTING_FLAGS.get(intent);
    return granting !== undefined && !granted.any(granting);
  });
}

export function intentNames(intents: GatewayIntentBits[]): string {
  return intents.map((intent) => GatewayIntentBits[intent]).join(",");
}

export function portalNames(intents: GatewayIntentBits[]): string {
  return intents
    .map((intent) => PORTAL_NAMES.get(intent) ?? GatewayIntentBits[intent])
    .join(", ");
}

export function keepModulesWithGrantedIntents(
  modules: Module[],
  flags: number | null
): Module[] {
  if (flags === null) return modules;

  return modules.filter((module) => {
    const missing = findMissingIntents(module, flags);
    if (missing.length === 0) return true;

    logger.warn(
      `Privileged intent not granted, skipping module | id = ${module.id} | intents = ${intentNames(missing)}`
    );
    return false;
  });
}

export function planGateway(
  core: Pick<Module, "intents" | "partials">,
  loadedModules: Module[],
  flags: number | null
): {
  coreMissing: GatewayIntentBits[];
  modules: Module[];
  unavailable: UnavailableModule[];
  intents: GatewayIntentBits[];
  partials: Partials[];
} {
  const coreMissing = flags === null ? [] : findMissingIntents(core, flags);
  const modules = keepModulesWithGrantedIntents(loadedModules, flags);
  const unavailable = loadedModules
    .filter((module) => !modules.includes(module))
    .map((module) => ({
      module,
      missingIntents: findMissingIntents(module, flags!),
    }));
  const declaring = [core, ...modules];
  return {
    coreMissing,
    modules,
    unavailable,
    intents: [...new Set(declaring.flatMap((module) => module.intents ?? []))],
    partials: [
      ...new Set(declaring.flatMap((module) => module.partials ?? [])),
    ],
  };
}
