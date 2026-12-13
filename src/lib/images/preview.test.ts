import { describe, expect, it } from "vitest";
import { animationOf, previewT } from "./preview.js";

describe("previewT", () => {
  it("translates from the bundle, with interpolation", async () => {
    const t = await previewT("sample", { title: "Fiche de {{name}}" });
    expect(t("title", { name: "Lolo" })).toBe("Fiche de Lolo");
  });

  it("serves several modules in one file", async () => {
    const a = await previewT("a", { key: "A" });
    const b = await previewT("b", { key: "B" });
    expect([a("key"), b("key")]).toEqual(["A", "B"]);
  });
});

describe("animationOf", () => {
  it("passes an animation on", () => {
    const data = Buffer.from("webp");
    expect(animationOf({ data, extension: "webp" })).toBe(data);
  });

  it("refuses the still card that replaces a failed animation", () => {
    expect(() =>
      animationOf({ data: Buffer.from("png"), extension: "png" })
    ).toThrow("the animation failed");
  });
});
