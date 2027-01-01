import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConfigType } from "#lib/module/config.js";
import type { Declared } from "#lib/module/declared.js";
import type { InteractionHandler } from "#lib/module/interaction.js";
import type { Module } from "#lib/module/module.js";
import type { Registry } from "#lib/module/registry.js";
import { COMPONENTS_LIMIT, componentCount, textLength } from "#lib/testing.js";
import { COMPONENTS_TEXT_LIMIT } from "#lib/text/format.js";

vi.mock("#core/config/services/config.service.js", () => ({
  default: {
    isConfigKey: () => true,
    getConfigForModuleIn: vi.fn(),
    updateConfigForModuleIn: vi.fn(),
  },
}));
vi.mock("#core/config/config-edit.js", () => ({
  resolveConfigurableModule: () => fakeModule,
  getConfigEntry: vi.fn(),
  refreshSourceConfigMessage: vi.fn(),
}));

const fakeModule = { id: "mod", name: "Mod" } as unknown as Module;
const { scalarListEditorMessage, registerScalarListEditorHandlers } =
  await import("./scalar-list-editor.js");
const { default: configService } =
  await import("#core/config/services/config.service.js");
const { getConfigEntry } = await import("#core/config/config-edit.js");

const t = ((key: string) => key) as never;
const getConfig = vi.mocked(configService.getConfigForModuleIn);
const entry = vi.mocked(getConfigEntry);

function rendered(values: unknown[], page?: number) {
  return scalarListEditorMessage(
    fakeModule,
    "list",
    values,
    "src",
    t,
    page
  ).map((container) => container.toJSON());
}

function customIds(json: unknown): string[] {
  return [...JSON.stringify(json).matchAll(/"custom_id":"([^"]+)"/g)].map(
    (match) => match[1]!
  );
}

const items = (count: number, type: "text" | "bool") =>
  Array.from({ length: count }, (_, i) =>
    type === "text" ? `item ${i}` : i % 2 === 0
  );

describe("scalar list editor pages", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    entry.mockReturnValue({
      name: "List",
      description: "",
      type: [ConfigType.STRING],
    });
  });

  it.each([
    [ConfigType.STRING, "text"],
    [ConfigType.BOOLEAN, "bool"],
  ] as const)(
    "stays under Discord's 40 components with 50 %s items",
    (type, kind) => {
      entry.mockReturnValue({ name: "List", description: "", type: [type] });
      for (let page = 0; page < 5; page++) {
        expect(
          componentCount(rendered(items(50, kind), page))
        ).toBeLessThanOrEqual(COMPONENTS_LIMIT);
      }
    }
  );

  it("shows the requested page, with removals keeping each item's index", () => {
    const ids = customIds(rendered(items(25, "text"), 1));

    expect(ids).toContain("remove-list-item:mod:list:src:10");
    expect(ids).toContain("remove-list-item:mod:list:src:19");
    expect(ids).not.toContain("remove-list-item:mod:list:src:9");
    expect(ids).not.toContain("remove-list-item:mod:list:src:20");
  });

  it("clamps a page past the end to the last one", () => {
    const ids = customIds(rendered(items(25, "text"), 9));

    expect(ids).toContain("remove-list-item:mod:list:src:24");
  });

  it("shows the first page for a page that is not a number", () => {
    const ids = customIds(rendered(items(25, "text"), Number.NaN));

    expect(ids).toContain("remove-list-item:mod:list:src:0");
  });

  it("has no page buttons when every item fits on one page", () => {
    const ids = customIds(rendered(items(10, "text")));

    expect(ids.some((id) => id.startsWith("scalar-list-page:"))).toBe(false);
  });

  it("cuts a long text item so the page stays within Discord's text limit", () => {
    const long = "x".repeat(4000);
    const components = rendered(Array.from({ length: 10 }, () => long));

    expect(textLength(components)).toBeLessThanOrEqual(COMPONENTS_TEXT_LIMIT);
  });

  it("turns the page from its buttons", async () => {
    const registered: Declared<InteractionHandler<never>>[] = [];
    registerScalarListEditorHandlers({
      register: (h: Declared<InteractionHandler<never>>) => registered.push(h),
    } as unknown as Registry);
    const turn = registered.find((h) => h.customId === "scalar-list-page")!;
    getConfig.mockResolvedValue({ get: () => items(25, "text"), t } as never);
    const update = vi.fn();

    await turn.execute(
      { guildId: "g1", update } as never,
      ["mod", "list", "src", "2"],
      undefined as never
    );

    const ids = customIds(
      update.mock.calls[0]![0].components.map((c: { toJSON(): unknown }) =>
        c.toJSON()
      )
    );
    expect(ids).toContain("remove-list-item:mod:list:src:24");
  });
});
