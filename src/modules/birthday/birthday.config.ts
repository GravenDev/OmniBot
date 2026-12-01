import { ConfigType, type ConfigSchema } from "#lib/module/config.js";
import { TIME_ZONES } from "#lib/time/calendar.js";

export const birthdayConfigSchema = {
  channel: {
    name: "Announcement channel",
    description:
      "Channel where birthdays are announced. Nothing is announced until it is set.",
    type: ConfigType.CHANNEL,
  },
  role: {
    name: "Birthday role",
    description:
      "Role given for the day to members whose birthday is announced. It is removed from everyone else at the next announcement.",
    type: ConfigType.ROLE,
  },
  timeZone: {
    name: "Time zone",
    description: "Time zone the server's days follow.",
    type: ConfigType.ENUM,
    options: TIME_ZONES,
    defaultValue: "Europe/Paris",
  },
  hour: {
    name: "Announcement hour",
    description: "Hour of the day (0 to 23) when the announcements are posted.",
    type: ConfigType.NUMBER,
    defaultValue: 9,
  },
  messages: {
    name: "Birthday messages",
    description:
      "Messages drawn at random and quoted on the birthday card (keep them short: two lines at most); {user} is replaced by the member. Empty: the built-in messages.",
    type: [ConfigType.STRING],
  },
  paradoxMilestones: {
    name: "Birthday paradox milestones",
    description:
      "Announce when the registrations reach the birthday paradox milestones (23 members, first shared date, 57 members).",
    type: ConfigType.BOOLEAN,
    defaultValue: true,
  },
  monthlyCalendar: {
    name: "Monthly calendar",
    description:
      "On the 1st of each month, post a calendar of the month's birthdays (members who chose to be announced only).",
    type: ConfigType.BOOLEAN,
    defaultValue: true,
  },
  loopCard: {
    name: "Loop the card",
    description:
      "Replay the animated card forever, resting on the landed confetti between two throws. Off: it plays once.",
    type: ConfigType.BOOLEAN,
    defaultValue: true,
  },
} satisfies ConfigSchema;

export type BirthdayConfigSchema = typeof birthdayConfigSchema;
