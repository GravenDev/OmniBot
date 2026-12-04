import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { TFunction } from "#lib/text/i18n.js";
import { parseGame } from "#modules/chess/games/pgn.js";
import type { RatingEmojis } from "#modules/chess/services/rating-emojis.service.js";
import { RATING_ORDER, playerSide } from "./ratings.js";
import type { ChessSession, GameAnalysis, GameSummary } from "./types.js";
import {
  type BoardOptions,
  EPHEMERAL_FLAGS,
  PUBLIC_FLAGS,
  accountMessage,
  chessView as drawView,
  listMessage,
  movePly,
  reportMessage,
  withNotice,
} from "./views.js";

vi.mock("#modules/chess/rendering/board.js", () => ({
  renderBoard: vi.fn(async () => Buffer.from("image")),
}));

/** The views service's call, with a stand-in for its queued renderer. */
const animate = vi.fn(async () => Buffer.from("webp"));
function chessView(
  ...args: [
    Parameters<typeof drawView>[0],
    TFunction,
    RatingEmojis,
    boolean?,
    BoardOptions?,
  ]
) {
  const [session, translate, emojis, ephemeral = true, options = {}] = args;
  return drawView(session, translate, emojis, ephemeral, options, animate);
}

const t: TFunction = (key, options) =>
  `${key}${options ? ` ${JSON.stringify(options)}` : ""}`;

const EMOJIS = Object.fromEntries(
  RATING_ORDER.map((rating) => [rating, `:${rating}:`])
) as RatingEmojis;

const game: GameSummary = {
  id: "g1",
  source: "lichess",
  white: "Alice",
  black: "Bob",
  result: "white",
  timeControl: "180+2",
  speed: "blitz",
  playedAt: new Date("2026-11-20T12:00:00Z"),
  url: null,
  pgn: "1. e4 e5 *",
};

const parsed = parseGame(game.pgn)!;

const analysis: GameAnalysis = {
  accuracies: { white: 91.23, black: 88.0 },
  ratings: ["best", "best"],
  evaluations: [
    { type: "cp", value: 0 },
    { type: "cp", value: 0 },
    { type: "cp", value: 0 },
  ],
  counts: {
    white: [{ rating: "best", count: 2 }],
    black: [],
  },
};

function session(overrides: Partial<ChessSession> = {}): ChessSession {
  return {
    id: "session-id",
    ownerId: "owner",
    mode: "view",
    view: "board",
    side: "white",
    games: [game],
    parsed,
    page: 1,
    ply: 2,
    flipped: false,
    expiresAt: Date.now() + 60_000,
    ...overrides,
  };
}

describe("chess message views", () => {
  it("lists each game with its outcome for the requested player and separators", () => {
    const message = listMessage(
      session({
        games: [
          { ...game, white: "Alice", black: "Bob" },
          { ...game, white: "Carol", black: "Alice", result: "black" },
        ],
        requestedPlayers: { lichess: "alice" },
      }),
      t,
      "fr"
    );
    const json = JSON.stringify(message);
    expect(message.flags).toBe(EPHEMERAL_FLAGS);
    expect(json).toContain("✅ **Alice – Bob**");
    expect(json).toContain("✅ **Carol – Alice**");
    expect(json).toContain('"type":14,"divider":true');
  });

  it("says which site could not be reached when the list comes from the other", () => {
    const json = JSON.stringify(
      listMessage(
        session({ games: [game], unavailableSites: ["chesscom"] }),
        t,
        "fr"
      )
    );
    expect(json).toContain("list.unavailable");
    expect(json).toContain("Chess.com");
  });

  it("marks the outcome of each site's linked account in a merged list", () => {
    const json = JSON.stringify(
      listMessage(
        session({
          games: [
            { ...game, white: "Alice", black: "Bob" },
            {
              ...game,
              source: "chesscom",
              white: "Carol",
              black: "alicecc",
              result: "black",
            },
          ],
          requestedPlayers: { lichess: "alice", chesscom: "alicecc" },
        }),
        t,
        "fr"
      )
    );
    expect(json).toContain("✅ **Alice – Bob**");
    expect(json).toContain("✅ **Carol – alicecc**");
  });

  it("offers a green watch button for a game still in progress", () => {
    const message = listMessage(
      session({
        games: [
          {
            ...game,
            ongoing: true,
            url: "https://lichess.org/abcd1234",
            result: "unknown",
          },
        ],
      }),
      t,
      "fr"
    );
    const json = JSON.stringify(message.components[0]?.toJSON());

    expect(json).toContain("chess-watch:session-id:0");
    expect(json).toContain('"label":"list.watch","style":3');
    expect(json).not.toContain('"label":"list.view"');
    expect(json).toContain("list.ongoing");
  });

  it("keeps the current page in a disabled middle button", () => {
    const message = listMessage(
      session({ games: Array.from({ length: 6 }, () => game), page: 2 }),
      t,
      "fr"
    );
    const actionRow = message.components[0]
      ?.toJSON()
      .components.at(-1) as ReturnType<typeof JSON.parse>;
    expect(actionRow.components[0]).toMatchObject({
      label: "<",
      disabled: false,
    });
    expect(actionRow.components[1]).toMatchObject({
      label: 'list.page {"current":2,"total":2}',
      disabled: true,
    });
    expect(actionRow.components[2]).toMatchObject({
      label: ">",
      disabled: true,
    });
  });

  it("uses side squares in the title and names the report", () => {
    const bundles = (["en", "fr"] as const).map(
      (lng) =>
        JSON.parse(
          readFileSync(new URL(`./i18n/${lng}.json`, import.meta.url), "utf8")
        ) as Record<string, string>
    );
    expect(bundles.map((bundle) => bundle["viewer.title"])).toEqual([
      "⬜ {{white}} · ⬛ {{black}}",
      "⬜ {{white}} · ⬛ {{black}}",
    ]);
    expect(bundles.map((bundle) => bundle["report.title"])).toEqual([
      "Report for {{player}} ({{side}})",
      "Rapport de {{player}} ({{side}})",
    ]);
    expect(bundles.map((bundle) => bundle["report.accuracy"])).toEqual([
      "Accuracy — {{value, number(minimumFractionDigits: 1; maximumFractionDigits: 1)}} %",
      "Précision — {{value, number(minimumFractionDigits: 1; maximumFractionDigits: 1)}} %",
    ]);
  });

  it("puts the players, subtitle and separator in the message, not the image", async () => {
    const message = await chessView(session(), t, EMOJIS, false);
    const json = JSON.stringify(message);
    expect(message.files).toHaveLength(1);
    expect(message.components).toHaveLength(2);
    expect(json).toContain("viewer.title");
    expect(json).toContain("viewer.subtitle");
    expect(json).toContain('"type":14,"divider":true');
    expect(json).toContain("attachment://board-session-id.png");
    expect(message.flags).toBe(PUBLIC_FLAGS);
  });

  it("keeps all three action buttons and disables the current board view", async () => {
    const message = await chessView(session(), t, EMOJIS);
    const container = message.components[0]?.toJSON() as ReturnType<
      typeof JSON.parse
    >;
    const nav = container.components.at(-2) as ReturnType<typeof JSON.parse>;
    expect(
      nav.components.map((button: { custom_id: string }) => button.custom_id)
    ).toEqual([
      "chess-nav:session-id:first",
      "chess-nav:session-id:prev",
      "chess-nav:session-id:flip",
      "chess-nav:session-id:next",
      "chess-nav:session-id:last",
    ]);
    const tools = container.components.at(-1) as ReturnType<typeof JSON.parse>;
    expect(
      tools.components.map((button: { custom_id: string }) => button.custom_id)
    ).toEqual([
      "chess-action:session-id:jump",
      "chess-action:session-id:animate",
    ]);
    const actions = message.components[1]?.toJSON() as ReturnType<
      typeof JSON.parse
    >;
    expect(
      actions.components.map(
        (button: { custom_id: string; label: string; disabled: boolean }) =>
          `${button.custom_id} ${button.label} ${button.disabled}`
      )
    ).toEqual([
      "chess-action:session-id:board ♟️ viewer.game true",
      "chess-action:session-id:analyse 🔍 viewer.analyse false",
      "chess-action:session-id:report 📊 viewer.report false",
      "chess-autoplay:session-id:play ▶ viewer.play false",
    ]);
  });

  it("offers to pause a board playing on its own", async () => {
    const message = await chessView(session({ ply: 1 }), t, EMOJIS, true, {
      playing: true,
    });
    const actions = message.components[1]?.toJSON() as ReturnType<
      typeof JSON.parse
    >;
    expect(actions.components.at(-1)).toMatchObject({
      custom_id: "chess-autoplay:session-id:pause",
      label: "⏸ viewer.pause",
      disabled: false,
    });
  });

  it("disables play on a game without moves", async () => {
    const message = await chessView(
      session({ parsed: { ...parsed, steps: [] }, ply: 0 }),
      t,
      EMOJIS
    );
    const actions = message.components[1]?.toJSON() as ReturnType<
      typeof JSON.parse
    >;
    expect(actions.components.at(-1)).toMatchObject({
      custom_id: "chess-autoplay:session-id:play",
      disabled: true,
    });
  });

  it("keeps play out of the report, which has no board to move", () => {
    const message = reportMessage(
      session({ analysis, mode: "report", view: "report" }),
      t,
      EMOJIS
    );
    expect(JSON.stringify(message)).not.toContain("chess-autoplay");
  });

  it("disables analyse and report for a variant, which Stockfish cannot rate", async () => {
    const base = session();
    const message = await chessView(
      session({ parsed: { ...base.parsed!, variant: "atomic" } }),
      t,
      EMOJIS
    );
    const actions = message.components[1]?.toJSON() as ReturnType<
      typeof JSON.parse
    >;
    expect(
      actions.components.map(
        (button: { custom_id: string; disabled: boolean }) =>
          `${button.custom_id} ${button.disabled}`
      )
    ).toEqual([
      "chess-action:session-id:board true",
      "chess-action:session-id:analyse true",
      "chess-action:session-id:report true",
      "chess-autoplay:session-id:play false",
    ]);
  });

  it("shortens a pasted player name so Discord still takes the message", async () => {
    const long = "W".repeat(5000);
    const message = await chessView(
      session({ games: [{ ...game, white: long }] }),
      t,
      EMOJIS
    );
    const json = JSON.stringify(message);
    expect(json).not.toContain("W".repeat(200));
    expect(json).toContain("W".repeat(40));
  });

  it("adds a transient notice below the three action buttons", async () => {
    const board = await chessView(session(), t, EMOJIS);
    const message = withNotice(board, "viewer.analysing");

    expect(message.components).toHaveLength(3);
    expect(message.files).toHaveLength(1);
    expect(message.flags).toBe(board.flags);
    expect(JSON.stringify(message.components[1]?.toJSON())).toContain(
      "chess-action"
    );
    expect(JSON.stringify(message.components[2]?.toJSON())).toContain(
      "viewer.analysing"
    );
  });

  it("shows the move and its evaluation in the analyse tab", async () => {
    const message = await chessView(
      session({ analysis, mode: "analyse", view: "analyse", ply: 1 }),
      t,
      EMOJIS
    );
    const json = JSON.stringify(message);
    expect(message.files).toHaveLength(1);
    expect(json).toContain("analyse.title");
    expect(json).toContain("analyse.evaluation");
    expect(json).toContain(":best: e4");
    expect(json).toContain(`${"⬜".repeat(8)}${"⬛".repeat(8)}`);
  });

  it("separates the board from the analysis readout", async () => {
    const message = await chessView(
      session({ analysis, mode: "analyse", view: "analyse", ply: 1 }),
      t,
      EMOJIS
    );
    const container = JSON.stringify(message.components[0]?.toJSON());
    expect(container.match(/"type":14,"divider":true/g)).toHaveLength(2);
  });

  it("disables the analyse button while that tab is open", async () => {
    const message = await chessView(
      session({ analysis, mode: "analyse", view: "analyse", ply: 1 }),
      t,
      EMOJIS
    );
    const actions = message.components[1]?.toJSON() as ReturnType<
      typeof JSON.parse
    >;
    expect(
      actions.components.map(
        (button: { custom_id: string; label: string; disabled: boolean }) =>
          `${button.custom_id} ${button.label} ${button.disabled}`
      )
    ).toEqual([
      "chess-action:session-id:board ♟️ viewer.game false",
      "chess-action:session-id:analyse 🔍 viewer.analyse true",
      "chess-action:session-id:report 📊 viewer.report false",
      "chess-autoplay:session-id:play ▶ viewer.play false",
    ]);
  });

  it("changes the gauge with the board state", async () => {
    const evaluated = {
      ...analysis,
      evaluations: [
        { type: "cp" as const, value: 0 },
        { type: "cp" as const, value: 1_000 },
        { type: "cp" as const, value: -1_000 },
      ],
    };
    const first = await chessView(
      session({ analysis: evaluated, view: "analyse", ply: 0 }),
      t,
      EMOJIS
    );
    const last = await chessView(
      session({ analysis: evaluated, view: "analyse", ply: 2 }),
      t,
      EMOJIS
    );

    expect(JSON.stringify(first)).toContain(
      `${"⬜".repeat(8)}${"⬛".repeat(8)}`
    );
    expect(JSON.stringify(last)).toContain("⬛".repeat(16));
  });

  it("attributes a final checkmate to the side that delivered it", async () => {
    const cases = [
      {
        pgn: "1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0",
        winner: "analyse.checkmateWhite",
        gauge: "⬜".repeat(16),
      },
      {
        pgn: "1. f3 e5 2. g4 Qh4# 0-1",
        winner: "analyse.checkmateBlack",
        gauge: "⬛".repeat(16),
      },
    ];
    for (const { pgn, winner, gauge } of cases) {
      const mated = parseGame(pgn)!;
      const ply = mated.steps.length;
      const message = await chessView(
        session({
          parsed: mated,
          ply,
          analysis: {
            ...analysis,
            ratings: Array.from({ length: ply }, () => "best" as const),
            evaluations: Array.from({ length: ply + 1 }, () => ({
              type: "cp" as const,
              value: 0,
            })).map((evaluation, index) =>
              index === ply ? { type: "mate" as const, value: 0 } : evaluation
            ),
          },
          view: "analyse",
        }),
        t,
        EMOJIS
      );
      const json = JSON.stringify(message);
      expect(json).toContain(winner);
      expect(json).toContain(gauge);
    }
  });

  it("moves through the game without leaving its plies", () => {
    expect(movePly(12, 5, "first")).toBe(0);
    expect(movePly(12, 5, "prev")).toBe(4);
    expect(movePly(12, 5, "next")).toBe(6);
    expect(movePly(12, 5, "last")).toBe(12);
    expect(movePly(12, 0, "prev")).toBe(0);
    expect(movePly(12, 12, "next")).toBe(12);
  });

  it("renders the tab stored on the session", async () => {
    const message = await chessView(
      session({ analysis, mode: "analyse", view: "analyse", ply: 1 }),
      t,
      EMOJIS
    );
    expect(JSON.stringify(message)).toContain("analyse.title");
  });

  it("reads the requested player's colour from a game", () => {
    expect(playerSide(game, "alice")).toBe("white");
    expect(playerSide(game, "BOB")).toBe("black");
    expect(playerSide(game, "Carol")).toBeNull();
    expect(playerSide(game)).toBeNull();
  });

  it("reports without a board attachment", () => {
    const message = reportMessage(
      session({ analysis, mode: "report" }),
      t,
      EMOJIS
    );
    const json = JSON.stringify(message);
    expect(message.files).toBeUndefined();
    expect(json).toContain(":best:");
    expect(json).toContain("91.2");
    expect(json).not.toContain(":critical:");
  });

  it("puts the other-side switch inside the report container", () => {
    const message = reportMessage(
      session({ analysis, mode: "report" }),
      t,
      EMOJIS
    );
    expect(message.components).toHaveLength(2);
    const container = message.components[0]?.toJSON() as ReturnType<
      typeof JSON.parse
    >;
    const other = container.components.at(-1);
    expect(other.components).toHaveLength(1);
    expect(other.components[0]).toMatchObject({
      custom_id: "chess-action:session-id:opponent",
      label: "🔄 report.otherSide",
    });
    expect(JSON.stringify(container)).not.toContain(
      "chess-action:session-id:board"
    );

    const actions = message.components[1]?.toJSON() as ReturnType<
      typeof JSON.parse
    >;
    expect(
      actions.components.map(
        (button: { custom_id: string; label: string; disabled: boolean }) =>
          `${button.custom_id} ${button.label} ${button.disabled}`
      )
    ).toEqual([
      "chess-action:session-id:board ♟️ viewer.game false",
      "chess-action:session-id:analyse 🔍 viewer.analyse false",
      "chess-action:session-id:report 📊 viewer.report true",
    ]);
  });

  it("titles the report with the player and side stored on the session", () => {
    const message = reportMessage(
      session({ analysis, mode: "report", side: "black" }),
      t,
      EMOJIS
    );
    const json = JSON.stringify(message);
    expect(json).toContain("report.title");
    expect(json).toContain("Bob");
    expect(json).toContain("report.side.black");

    const flipped = reportMessage(
      session({ analysis, mode: "report", side: "white" }),
      t,
      EMOJIS
    );
    expect(JSON.stringify(flipped)).toContain("Alice");
    expect(JSON.stringify(flipped)).toContain("report.side.white");
  });

  it("marks public reports differently from ephemeral responses", () => {
    expect(
      reportMessage(session({ analysis, mode: "report" }), t, EMOJIS, false)
        .flags
    ).toBe(PUBLIC_FLAGS);
  });

  it("writes the accuracy with the reader's decimal separator", async () => {
    const { default: i18next } = await import("i18next");
    const i18n = i18next.createInstance();
    const bundle = (lng: string) =>
      JSON.parse(
        readFileSync(new URL(`./i18n/${lng}.json`, import.meta.url), "utf8")
      ) as Record<string, string>;
    await i18n.init({
      interpolation: { escapeValue: false },
      resources: { fr: { chess: bundle("fr") }, en: { chess: bundle("en") } },
    });

    expect(
      i18n.t("report.accuracy", { ns: "chess", lng: "fr", value: 87.25 })
    ).toBe("Précision — 87,3 %");
    expect(
      i18n.t("report.accuracy", { ns: "chess", lng: "en", value: 87 })
    ).toBe("Accuracy — 87.0 %");
  });

  it("shows a near-zero evaluation without a minus sign", async () => {
    const tiny = {
      ...analysis,
      evaluations: analysis.evaluations.map(() => ({
        type: "cp" as const,
        value: -4,
      })),
    };
    const json = JSON.stringify(
      await chessView(session({ analysis: tiny, view: "analyse" }), t, EMOJIS)
    );
    expect(json).toContain("0.0");
    expect(json).not.toContain("-0.0");
  });

  it("clamps the accuracy to the reported side's display range", () => {
    const unbounded = {
      ...analysis,
      accuracies: { white: -42, black: 173 },
    };
    const white = JSON.stringify(
      reportMessage(session({ analysis: unbounded, side: "white" }), t, EMOJIS)
    );
    const black = JSON.stringify(
      reportMessage(session({ analysis: unbounded, side: "black" }), t, EMOJIS)
    );

    // The translation formats the number: the view hands it bounded.
    expect(white).toContain('\\"value\\":0}');
    expect(white).not.toContain("-42");
    expect(black).toContain('\\"value\\":100}');
    expect(black).not.toContain("173");
  });

  it("renders animated board views with range subtitles and accuracy summary", async () => {
    const full = await chessView(session({ animated: true }), t, EMOJIS);
    expect(JSON.stringify(full)).toContain("board-session-id.webp");
    expect(JSON.stringify(full)).toContain("viewer.subtitleAnimated");

    const ranged = await chessView(
      session({
        animated: true,
        view: "analyse",
        analysis,
        range: { from: 1, to: 1 },
      }),
      t,
      EMOJIS
    );
    const json = JSON.stringify(ranged);
    expect(json).toContain("viewer.subtitleAnimatedRange");
    expect(json).toContain("analyse.animatedSummary");
    expect(json).toContain("chess-action:session-id:range");
  });

  it("disables ▶ while the board's animation is being made", async () => {
    const json = JSON.stringify(
      await chessView(session({ view: "board" }), t, EMOJIS, true, {
        busy: "animate",
      })
    );
    expect(json).toMatch(
      /"custom_id":"chess-autoplay:session-id:play"[^}]*"disabled":true/
    );
  });

  it("labels the animated range in the guild's language", async () => {
    const range = { from: 2, to: 2 };
    const fr = JSON.stringify(
      await chessView(
        session({ animated: true, range, locale: "fr" }),
        t,
        EMOJIS
      )
    );
    const en = JSON.stringify(
      await chessView(session({ animated: true, range }), t, EMOJIS)
    );
    expect(fr).toContain('\\"range\\":\\"1n\\"');
    expect(en).toContain('\\"range\\":\\"1b\\"');
  });

  it("says the animation of a long game skips positions", async () => {
    const moves = Array.from(
      { length: 50 },
      (_, i) => `${2 * i + 1}. Nf3 Nf6 ${2 * i + 2}. Ng1 Ng8`
    ).join(" ");
    const long = parseGame(`${moves} *`)!;
    const json = JSON.stringify(
      await chessView(session({ animated: true, parsed: long }), t, EMOJIS)
    );
    expect(json).toContain("viewer.subtitleAnimated");
    expect(json).toContain(
      'viewer.sampled {\\"frames\\":\\"120\\",\\"positions\\":\\"201\\"}'
    );

    const short = JSON.stringify(
      await chessView(session({ animated: true }), t, EMOJIS)
    );
    expect(short).not.toContain("viewer.sampled");
  });

  it("renders accountMessage for linked and unlinked platforms", () => {
    const mixed = JSON.stringify(accountMessage({ lichess: "Alice" }, t));
    expect(mixed).toContain("chess-account:unlink:lichess");
    expect(mixed).toContain("chess-account:link:chesscom");

    const empty = JSON.stringify(accountMessage({}, t));
    expect(empty).toContain("chess-account:link:lichess");
    expect(empty).toContain("chess-account:link:chesscom");
  });
});
