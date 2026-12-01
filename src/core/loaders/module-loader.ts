import * as fs from "fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "path";
import {
  type ConfigSchema,
  isEnumEntry,
  MAX_SELECT_VALUES,
} from "#lib/module/config.js";
import { DeclarationType, type Declared } from "#lib/module/declared.js";
import type { Module } from "#lib/module/module.js";
import { isDevMode } from "#lib/runtime/env.js";
import { loggerMaker } from "#lib/runtime/logger.js";
import { addTranslations } from "#lib/text/i18n.js";

const logger = loggerMaker("modules");

const __dirname = path.resolve(
  fileURLToPath(import.meta.url),
  "..",
  "..",
  ".."
);

/**
 * Scan a module directory for an `i18n/` sub-folder and register every JSON
 * file found there as a translation bundle under the module's namespace.
 */
export async function loadModuleI18n(
  moduleId: string,
  modulePath: string
): Promise<void> {
  const i18nDir = path.resolve(modulePath, "i18n");

  let files: string[];
  try {
    files = await fs.readdir(i18nDir);
  } catch {
    // No i18n directory – nothing to load.
    return;
  }

  for (const file of files) {
    const match = file.match(/^(.+)\.json$/);
    if (!match) continue;

    const lng = match[1];
    if (!lng) continue;

    const filePath = path.resolve(i18nDir, file);
    const content = await import(pathToFileURL(filePath).href, {
      with: { type: "json" },
    });

    addTranslations(lng, moduleId, content.default ?? content);
    logger.debug(`Loaded i18n | lng = ${lng} | ns = ${moduleId}`);
  }
}

export async function loadModules(basePath: string): Promise<Module[]> {
  logger.info(`Finding modules | path = ${basePath}`);

  const modules: Module[] = [];
  const moduleFolder = path.resolve(__dirname, basePath);

  const moduleFolderFiles = await fs.readdir(moduleFolder, {
    withFileTypes: true,
  });

  const moduleNames = moduleFolderFiles
    .filter(
      (dirent) =>
        dirent.isDirectory() ||
        logger.warn(`Skipping non-directory module | path = ${dirent.name}`)
    )
    .map((dirent) => dirent.name);

  for (const folder of moduleNames) {
    const modulePath = path.resolve(moduleFolder, folder);
    const module = await loadModule(modulePath);

    if (!module) {
      logger.warn(`Module not found or invalid | path = ${modulePath}`);
      continue;
    }

    if (module.devOnly && !isDevMode()) {
      logger.info(`Skipping dev-only module | id = ${module.id}`);
      continue;
    }

    modules.push(module);
  }

  logger.info("Finished finding modules");

  return modules;
}

export async function loadModule(modulePath: string): Promise<Module | null> {
  logger.info(`\tResolving module | path = ${modulePath}`);

  const moduleEntryPoint = (await fs.readdir(modulePath)).find(
    (file) => file.match(/\.module\.ts$/) || file.match(/\.module\.js$/)
  );

  if (!moduleEntryPoint) {
    logger.warn(`\tModule entry point not found | path = ${modulePath}`);
    return null;
  }

  const moduleFilePath = path.resolve(modulePath, moduleEntryPoint);

  let imported: { default: Declared<Module> };
  try {
    imported = await import(pathToFileURL(moduleFilePath).href);
  } catch (error) {
    // One broken module must not take down the whole boot.
    logger.error(
      { err: error },
      `\tFailed to import module, skipping | path = ${moduleFilePath}`
    );
    return null;
  }

  const module = imported.default;
  if (module.type !== DeclarationType.Module) {
    logger.warn(`\tInvalid module | path = ${moduleFilePath}`);
    return null;
  }

  for (const key of findTruncatedEnums(module)) {
    logger.warn(
      `\tEnum has more options than a select menu can show, the rest cannot be selected | id = ${module.id} | key = ${key} | max = ${MAX_SELECT_VALUES}`
    );
  }

  // Load translation bundles for this module
  await loadModuleI18n(module.id, modulePath);

  logger.info(`\tModule resolved successfully | id = ${module.id}`);

  return module;
}

export function findTruncatedEnums(module: Module): string[] {
  const config: ConfigSchema = module.config ?? {};
  return Object.entries(config)
    .filter(
      ([, entry]) =>
        isEnumEntry(entry) && entry.options.length > MAX_SELECT_VALUES
    )
    .map(([key]) => key);
}

export function findDuplicateDeclarations(modules: Module[]): string[] {
  const commandOwners = new Map<string, string[]>();
  const customIdOwners = new Map<string, string[]>();

  for (const module of modules) {
    for (const command of module.registry.commands) {
      const owners = commandOwners.get(command.data.name) ?? [];
      commandOwners.set(command.data.name, [...owners, module.id]);
    }
    for (const handler of module.registry.interactionHandlers) {
      const owners = customIdOwners.get(handler.customId) ?? [];
      customIdOwners.set(handler.customId, [...owners, module.id]);
    }
  }

  const duplicates: string[] = [];
  for (const [name, owners] of commandOwners) {
    if (owners.length > 1) {
      duplicates.push(`command "${name}" | modules = ${owners.join(",")}`);
    }
  }
  for (const [customId, owners] of customIdOwners) {
    if (owners.length > 1) {
      duplicates.push(`customId "${customId}" | modules = ${owners.join(",")}`);
    }
  }
  return duplicates;
}
