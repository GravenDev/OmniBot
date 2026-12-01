import { TimestampStyles, time } from "discord.js";
import type { TFunction } from "#lib/text/i18n.js";
import { nextUtcMidnight, startOfUtcDay } from "./days.js";

export const REMINDER_HOUR_UTC = 18;

const MESSAGE_LIMIT = 2000;

export function reminderTime(date: Date): Date {
  const start = startOfUtcDay(date);
  return new Date(start.getTime() + REMINDER_HOUR_UTC * 60 * 60 * 1000);
}

export function reminderTimestamp(now: Date): string {
  return time(reminderTime(now), TimestampStyles.ShortTime);
}

export interface ReminderMessage {
  content: string;
  allowedMentions: { users: string[] };
}

export function reminderMessages(
  t: TFunction,
  userIds: string[],
  mentionable: ReadonlySet<string>,
  now: Date
): ReminderMessage[] {
  if (userIds.length === 0) {
    return [];
  }
  const deadline = time(nextUtcMidnight(now), TimestampStyles.RelativeTime);
  const render = (ids: string[]) =>
    t("remind.message", {
      users: ids.map((id) => `<@${id}>`).join(" "),
      deadline,
    });
  const message = (ids: string[]): ReminderMessage => ({
    content: render(ids),
    allowedMentions: { users: ids.filter((id) => mentionable.has(id)) },
  });

  const messages: ReminderMessage[] = [];
  let batch: string[] = [];
  for (const userId of userIds) {
    if (batch.length > 0 && render([...batch, userId]).length > MESSAGE_LIMIT) {
      messages.push(message(batch));
      batch = [];
    }
    batch.push(userId);
  }
  messages.push(message(batch));
  return messages;
}
