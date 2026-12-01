import type { Client, GatewayIntentBits } from "discord.js";
import type { Module } from "#lib/module/module.js";

/** A module left out at startup because Discord did not grant an intent it needs. */
export interface UnavailableModule {
  module: Module;
  missingIntents: GatewayIntentBits[];
}

export let modules: Module[] = [];
export let unavailableModules: UnavailableModule[] = [];
export let client!: Client;
// Every module found at startup, whether it loaded or not.
let foundModules: readonly Module[] = [];

export function setRuntime(
  loadedModules: Module[],
  discordClient: Client,
  unavailable: UnavailableModule[] = []
) {
  modules = loadedModules;
  unavailableModules = unavailable;
  foundModules = [...loadedModules, ...unavailable.map(({ module }) => module)];
  client = discordClient;
}

/**
 * Drops the modules whose onLoad failed from `modules`, so that nothing they
 * registered before throwing (commands, interaction handlers) is dispatched
 * or synced.
 */
export function dropFailedModules(failed: ReadonlySet<string>) {
  for (let i = modules.length - 1; i >= 0; i--) {
    if (failed.has(modules[i]!.id)) modules.splice(i, 1);
  }
}

/**
 * Every module found at startup, loaded or not: a module whose onLoad failed
 * still has its members' stored data to delete.
 */
export function everyModule(): readonly Module[] {
  return foundModules;
}
