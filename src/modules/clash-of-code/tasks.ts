import { declareTask } from "#lib/module/task.js";
import { loggerMaker } from "#lib/runtime/logger.js";
import watcher from "./services/watcher.service.js";

const logger = loggerMaker("clash-of-code");

export function clashOfCodeTasks() {
  return [
    declareTask({
      id: "resume-watch",
      schedule: "0 * * * *",
      runOnStart: true,
      async run() {
        const resumed = await watcher.resume();
        if (resumed > 0) {
          logger.info(`Clash watches resumed | count = ${resumed}`);
        }
      },
    }),
  ];
}
