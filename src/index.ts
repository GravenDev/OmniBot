import { fileURLToPath } from "node:url";
import path from "path";
import { Client, Events } from "discord.js";
import { syncCommands } from "#core/boot/command-loader.js";
import {
  fetchApplicationFlags,
  intentNames,
  planGateway,
} from "#core/boot/intent-guard.js";
import {
  loadGlobalEvents,
  loadModuleEvents,
} from "#core/boot/listener-loader.js";
import {
  findDuplicateDeclarations,
  loadModuleI18n,
  loadModules,
} from "#core/boot/module-loader.js";
import {
  startMaintenanceTasks,
  startModuleTasks,
  stopAllTasks,
} from "#core/boot/task-scheduler.js";
import { registerCoreDeclarations } from "#core/core-declarations.js";
import coreModule from "#core/core.module.js";
import httpService from "#core/http/services/http.service.js";
import {
  clearHealthFile,
  healthFileReporter,
} from "#core/monitoring/health-file.js";
import { botHealth, databaseProbe } from "#core/monitoring/health.js";
import { startHeartbeat } from "#core/monitoring/heartbeat.js";
import { uptimeKumaReporter } from "#core/monitoring/uptime-kuma.js";
import { setRuntime } from "#core/runtime.js";
import prisma, { Prisma } from "#lib/runtime/database.js";
import { isDevMode, uptimeKumaPushUrl } from "#lib/runtime/env.js";
import logger from "#lib/runtime/logger.js";
import { initI18n } from "#lib/text/i18n.js";
import sql = Prisma.sql;

try {
  await prisma.$queryRaw<number>(sql`SELECT 1`);
} catch {
  logger.error(
    "Failed to connect to the database. Please check your configuration or start the database."
  );
  process.exit(1);
}

const token = process.env["DISCORD_TOKEN"];

await initI18n();

const corePath = path.resolve(fileURLToPath(import.meta.url), "..", "core");
await loadModuleI18n("core", corePath);

const [loadedModules, applicationFlags] = await Promise.all([
  loadModules("./modules"),
  fetchApplicationFlags(token),
]);

const { coreMissing, modules, unavailable, intents, partials } = planGateway(
  coreModule,
  loadedModules,
  applicationFlags
);
if (coreMissing.length > 0) {
  logger.fatal(
    `Privileged intent required by the core is not granted, exiting | intents = ${intentNames(coreMissing)}`
  );
  process.exit(1);
}

const client = new Client({
  intents: intents,
  partials: partials,
});
setRuntime(modules, client, unavailable);

let stopMonitoring: (() => Promise<void>) | null = null;

client.once(Events.ClientReady, async (readyClient) => {
  // Started once ready, so a startup is not reported as an outage.
  const uptimeKuma = uptimeKumaReporter(uptimeKumaPushUrl());
  const probeDatabase = databaseProbe(() => prisma.$queryRaw(sql`SELECT 1`));
  stopMonitoring = startHeartbeat({
    check: () => botHealth(readyClient, probeDatabase),
    // The health file only serves the image's HEALTHCHECK: not in development.
    reporters: [
      ...(isDevMode() ? [] : [healthFileReporter()]),
      ...(uptimeKuma ? [uptimeKuma] : []),
    ],
  });

  const failed = new Set<string>();
  for (const module of modules) {
    try {
      await module.onLoad?.(readyClient, module.registry);
    } catch (error) {
      // One failing module must not prevent the others (and the core)
      // from loading.
      logger.error(
        { err: error },
        `Module onLoad failed, skipping | id = ${module.id}`
      );
      failed.add(module.id);
      continue;
    }
    loadModuleEvents(readyClient, module);
    startModuleTasks(readyClient, module);
  }

  for (const module of [
    ...modules,
    ...unavailable.map((entry) => entry.module),
  ]) {
    startMaintenanceTasks(readyClient, module);
  }

  // Dropped from the shared list so that nothing it registered before
  // throwing (commands, interaction handlers) is dispatched or synced.
  for (let i = modules.length - 1; i >= 0; i--) {
    if (failed.has(modules[i]!.id)) modules.splice(i, 1);
  }

  try {
    await registerCoreDeclarations(coreModule.registry);
    loadGlobalEvents(readyClient);
  } catch (err) {
    logger.fatal({ err }, "Core failed to load, exiting");
    process.exit(1);
  }

  for (const duplicate of findDuplicateDeclarations([...modules, coreModule])) {
    logger.error(`Duplicate declaration, first match wins | ${duplicate}`);
  }

  try {
    await httpService.start();
  } catch (err) {
    logger.error({ err }, "Optional HTTP server failed to start");
  }

  try {
    await syncCommands(readyClient, modules);
  } catch (err) {
    logger.error({ err }, "Command sync failed");
  }
});

process.on("unhandledRejection", (reason) => {
  logger.error({ err: reason }, "Unhandled promise rejection");
});

process.on("uncaughtException", (err) => {
  logger.fatal({ err }, "Uncaught exception, exiting");
  process.exit(1);
});

// A file left by a crash would pass the first healthcheck of a restarted
// container before it reaches Discord, wherever /tmp is not a tmpfs.
await clearHealthFile().catch(() => undefined);

await client.login(token);

let shuttingDown = false;

const shutdown = async () => {
  if (shuttingDown) return;
  shuttingDown = true;

  logger.info("Shutting down...");
  stopAllTasks();
  await httpService.stop().catch(() => undefined);
  await stopMonitoring?.();
  await clearHealthFile().catch(() => undefined);
  try {
    await client.destroy();
    await prisma.$disconnect();
  } catch (err) {
    logger.error({ err }, "Error during shutdown");
    process.exit(1);
  }
  process.exit(0);
};

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
