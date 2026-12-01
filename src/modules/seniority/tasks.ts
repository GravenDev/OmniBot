import moduleService from "#core/guild-modules/services/module.service.js";
import type { Module } from "#lib/module/module.js";
import { declareTask } from "#lib/module/task.js";
import type { SeniorityConfigSchema } from "./seniority.config.js";
import daily from "./services/daily.service.js";
import overrides from "./services/overrides.service.js";

export function seniorityTasks(module: Module<SeniorityConfigSchema>) {
  return [
    // Hourly: each guild posts at its own hour, in its own time zone. Running
    // at start catches up today's announcements after a restart.
    declareTask({
      id: "daily-announcements",
      schedule: "0 * * * *",
      runOnStart: true,
      run: (client) => daily.runAllGuildDays(client, module),
    }),
  ];
}

/**
 * Run even where the module is skipped (a missing privileged intent) or its
 * `onLoad` failed: a recomputed seniority must still be deleted a year after
 * the member left.
 */
export function seniorityMaintenanceTasks(moduleId: string) {
  return [
    declareTask({
      id: "sweep-departures",
      schedule: "30 4 * * *",
      // A night missed while the bot was down is caught up at start.
      runOnStart: true,
      async run(client) {
        await overrides.sweepDepartures(client, async (guildId) =>
          (await moduleService.getActivatedGuildIds(moduleId)).includes(guildId)
        );
      },
    }),
  ];
}
