import { describe, expect, it } from "vitest";
import type { Module } from "#lib/module/module.js";
import {
  dropFailedModules,
  everyModule,
  modules,
  setRuntime,
} from "./runtime.js";

const named = (id: string) => ({ id }) as Module;

describe("dropFailedModules", () => {
  it("drops the failed modules from the loaded ones but keeps them in every module", () => {
    setRuntime([named("a"), named("b"), named("c")], {} as never, [
      { module: named("u"), missingIntents: [] },
    ]);

    dropFailedModules(new Set(["b"]));

    expect(modules.map(({ id }) => id)).toEqual(["a", "c"]);
    expect(everyModule().map(({ id }) => id)).toEqual(["a", "b", "c", "u"]);
  });
});
