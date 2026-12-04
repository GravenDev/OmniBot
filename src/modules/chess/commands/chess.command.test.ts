import { describe, expect, it } from "vitest";
import chessCommand from "./chess.command.js";

interface CommandOption {
  name: string;
  required?: boolean;
  options?: CommandOption[];
  choices?: Array<{ value: string }>;
}

const subcommands = (chessCommand.data.toJSON().options ??
  []) as CommandOption[];

function subcommand(name: string): CommandOption | undefined {
  return subcommands.find((entry) => entry.name === name);
}

function option(subName: string, name: string): CommandOption | undefined {
  return subcommand(subName)?.options?.find((entry) => entry.name === name);
}

describe("/chess command layout", () => {
  it("exposes four flat subcommands with no subcommand groups", () => {
    expect(subcommands.map((entry) => entry.name)).toEqual([
      "games",
      "game",
      "watch",
      "account",
    ]);
  });

  it("offers optional platform, username and member on games and watch", () => {
    for (const name of ["games", "watch"]) {
      expect(option(name, "platform")).toMatchObject({
        name: "platform",
        required: false,
        choices: [{ value: "lichess" }, { value: "chesscom" }],
      });
      expect(option(name, "username")).toMatchObject({
        name: "username",
        required: false,
      });
      expect(option(name, "member")).toMatchObject({
        name: "member",
        required: false,
      });
    }
    expect(option("watch", "url")).toMatchObject({
      name: "url",
      required: false,
    });
  });

  it("takes an optional URL on /chess game (empty opens PGN modal)", () => {
    expect(subcommand("game")?.options?.map((entry) => entry.name)).toEqual([
      "url",
    ]);
    expect(option("game", "url")).toMatchObject({
      name: "url",
      required: false,
    });
  });

  it("takes no options on /chess account", () => {
    expect(subcommand("account")?.options ?? []).toEqual([]);
  });
});
