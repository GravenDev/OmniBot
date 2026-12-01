import { Collection } from "discord.js";
import { describe, expect, it, vi } from "vitest";

const loadAllMembers = vi.hoisted(() => vi.fn());
vi.mock("#lib/discord/guild-members.js", () => ({ loadAllMembers }));

const { default: roleService } = await import("./role.service.js");

describe("roleService.dropAll", () => {
  it("takes the role back from holders not cached yet, such as after a restart", async () => {
    const remove = vi.fn(async () => undefined);
    const role: any = { id: "role", members: new Collection() };
    role.guild = { id: "g1" };
    // Alice got the role before a restart: only a full load caches her.
    loadAllMembers.mockImplementation(async () => {
      role.members.set("alice", { roles: { remove } });
    });

    await roleService.dropAll({ get: () => role } as never, "g1");

    expect(loadAllMembers).toHaveBeenCalledWith(role.guild);
    expect(remove).toHaveBeenCalledWith(role);
  });

  it("still takes the role back from the cached holders when the full load fails", async () => {
    const remove = vi.fn(async () => undefined);
    const role: any = {
      id: "role",
      guild: { id: "g1" },
      members: new Collection([["bob", { roles: { remove } }]]),
    };
    loadAllMembers.mockRejectedValueOnce(new Error("rate limited"));

    await roleService.dropAll({ get: () => role } as never, "g1");

    expect(remove).toHaveBeenCalledWith(role);
  });
});
