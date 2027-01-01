import { describe, expect, it } from "vitest";
import { quoteEachLine, stripLineMarkup, truncate } from "./markdown.js";

describe("truncate", () => {
  it("drops an emoji longer than the whole budget rather than split it", () => {
    expect(truncate("👨‍👩‍👧 hi", 6)).toBe("…");
  });

  it("cuts inside a character longer than the whole budget rather than drop it", () => {
    const zalgo = `a${"\u0301".repeat(200)}`;

    expect(truncate(zalgo, 10)).toBe(`a${"\u0301".repeat(8)}…`);
  });

  it.each(["1", " ", "!", "\u0301"])(
    "cuts inside such a character on %j too, not only on a letter",
    (base) => {
      const zalgo = `${base}${"\u0301".repeat(200)} suite`;

      expect(truncate(zalgo, 10)).toBe(`${zalgo.slice(0, 9)}…`);
    }
  );

  it("drops a keycap longer than the whole budget", () => {
    expect(truncate("1️⃣ hi", 3)).toBe("…");
  });

  it.each([
    ["a family", "👨‍👩‍👧"],
    ["a flag", "🇫🇷"],
    ["a skin tone", "👍🏽"],
    ["a keycap", "1️⃣"],
  ])("never splits %s", (_name, emoji) => {
    const text = `${"a".repeat(7)}${emoji}${"b".repeat(20)}`;

    expect(truncate(text, 10)).toBe(`${"a".repeat(7)}…`);
  });

  it("keeps a short text", () => {
    expect(truncate("short", 10)).toBe("short");
  });

  it("never splits an emoji", () => {
    expect(truncate("ab😀c", 4)).toBe("ab…");
    expect(truncate("😀😀😀😀", 5)).toBe("😀😀…");
  });

  it("stays within the limit counted the way Discord counts it", () => {
    const truncated = truncate("😀".repeat(600), 1024);
    expect(truncated.length).toBeLessThanOrEqual(1024);
    expect(truncated.endsWith("😀…")).toBe(true);
  });

  it("closes a spoiler the cut would leave open", () => {
    const truncated = truncate(`intro ||${"secret ".repeat(20)}||`, 30);
    expect(truncated).toBe(`intro ||${"secret ".repeat(2)}secre||…`);
    expect(truncated.length).toBeLessThanOrEqual(30);
    expect(truncate(`||a|| ${"b".repeat(40)}`, 20)).toBe(
      `||a|| ${"b".repeat(13)}…`
    );
  });

  it("keeps the text around a lone || such as code", () => {
    expect(truncate(`a || b ${"c".repeat(40)}`, 20)).toBe(
      `a || b ${"c".repeat(10)}||…`
    );
  });
});

describe("quoteEachLine", () => {
  it("quotes every line, empty ones included", () => {
    expect(quoteEachLine("first\n\nthird")).toBe("> first\n> \n> third");
  });

  it("quotes a single line", () => {
    expect(quoteEachLine("only")).toBe("> only");
  });
});

describe("stripLineMarkup", () => {
  it("drops what starts a heading, small text or quote line, stacked or not", () => {
    expect(
      stripLineMarkup(
        "# Big\n## Mid\n### Small\n-# tiny\n> said\n>>> block\n> -# both"
      )
    ).toBe("Big\nMid\nSmall\ntiny\nsaid\nblock\nboth");
  });

  it("keeps the same marks elsewhere, and list items", () => {
    expect(stripLineMarkup("a # b > c\n- item\n#tag")).toBe(
      "a # b > c\n- item\n#tag"
    );
  });
});
