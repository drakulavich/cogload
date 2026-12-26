import type { On } from "claude-code";
import { describe, expect, test } from "claude-code/testing";
import type { Engine } from "claude-code/testing";
import {
  METRICS,
  SURFACES,
  ENGINE_BAND,
  DAY_MS,
  HOME,
  BIN,
  iso,
  recorded,
  read,
  edited,
  live,
  CALM_20,
  CALM_37,
  CALM_DUE,
  FRIED,
  AFTER,
  WARMING_10,
  HEATING_20,
  EMPTY_DAY,
  NOW,
  clock,
  runCount,
  commands,
  calls,
  paths,
  toastTimeouts,
  rivals,
  engine,
  start,
  turnOnly,
  turnStart,
  turn,
  mount,
  band,
  REST_MS,
  hhmm,
  hm,
  REST_0940,
  REST_1541,
  DROP,
  cogload,
  typed,
  MONDAY,
  HOUR,
  NO_PARTS,
  today,
  FRIDAY,
  explain,
  WELCOME,
  MISSING,
  OLDER,
  STATUS,
  TODAY,
  expectNoHome,
  rig,
} from "./engine";
import type { Answer, Live, Run } from "./engine";
import { AFTER_A_BREAK } from "./status-recording";

describe("reading", () => {
  test("cogload's own line after a break draws today's total", async ($, on) => {
    engine(on, [{ stdout: AFTER_A_BREAK }], [], [], { welcomed: true });
    await clock.set(Date.parse("2026-10-03T10:40:30.000Z"));
    await start($);
    expect(await band($)).toBe("● Calm · active for 1h20");
  });

  for (const surface of SURFACES) {
    test(`draws the full line after session.start (${surface})`, async ($, on) => {
      engine(on, [read(CALM_20)]);
      await start($);
      expect(await band($, {}, surface)).toBe(`● Calm · rest at ${hm(REST_0940)} · active for 15m`);
    });
  }

  test("a later turn replaces the reading", async ($, on) => {
    engine(on, [read("2026-09-18T15:04:30.000Z"), read("2026-09-18T15:05:30.000Z")]);
    await start($);
    expect(await band($)).toBe(`● Calm · 4 sessions · rest at ${hm(REST_1541)} · active for 5m`);
    await clock.advance(30_000);
    await turn($);
    expect(await band($)).toBe(`● Warming · 5 sessions · rest at ${hm(REST_1541)} · active for 10m`);
  });

  test("a subagent's turn runs no cogload status, the person's turn does", async ($, on) => {
    engine(on, [read(CALM_20), read(CALM_20)]);
    await start($);
    expect(runCount).toBe(1);
    await turnOnly($, "agent-1");
    await clock.advance(0);
    expect(runCount).toBe(1);
    await turn($);
    expect(runCount).toBe(2);
  });

  test("a failed run keeps the last good reading", async ($, on) => {
    const logs: string[] = [];
    engine(on, [read(CALM_20), { exitCode: 1 }], logs);
    await start($);
    await turn($);
    expect(await band($)).toBe(`● Calm · rest at ${hm(REST_0940)} · active for 15m`);
    expect(logs).toEqual(["exit 1"]);
  });

  test("keeps the band beneath on screen under its own line", async ($, on) => {
    engine(on, [read(CALM_20)]);
    await start($);
    const texts = await (await mount($)).findAll({ type: "Text" });
    expect(texts.map((t) => t.text)).toEqual(["● Calm", ` · rest at ${hm(REST_0940)} · active for 15m`, ENGINE_BAND]);
  });

  test("a failed first run draws no band", async ($, on) => {
    engine(on, [{ exitCode: 1 }]);
    await start($);
    expect(await band($)).toBe("");
  });

  // The clock stands at CALM_20's asOf, 09:19:30.
  for (const [name, run] of [
    ["schema 2", edited(CALM_20, { schema: 2 })],
    ["broken JSON", { stdout: "{" }],
    ["a level without an index", edited(CALM_20, { index: null })],
    ["an index out of range", edited(CALM_20, { index: 101 })],
    ["asOf two minutes ahead", edited(CALM_20, { asOf: "2026-09-14T09:21:30.000Z" })],
    ["asOf without an instant timezone", edited(CALM_20, { asOf: "2026-09-14" })],
    ["two lines", { stdout: `warning\n${recorded(CALM_20)}` }],
    ["restAt that is no instant", edited(CALM_20, { restAt: "09:40" })],
    ["restMin 0", edited(CALM_20, { restMin: 0 })],
    ["restMin 61", edited(CALM_20, { restMin: 61 })],
    ["restMin 1.5", edited(CALM_20, { restMin: 1.5 })],
  ] as const) {
    test(`rejects ${name}`, async ($, on) => {
      const logs: string[] = [];
      engine(on, [run], logs);
      await start($);
      expect(await band($)).toBe("");
      expect(logs).toEqual(["bad line"]);
    });
  }

  test("accepts asOf less than a minute ahead", async ($, on) => {
    engine(on, [edited(CALM_20, { asOf: "2026-09-14T09:20:00.000Z" })]);
    await start($);
    expect(await band($)).toBe(`● Calm · rest at ${hm(REST_0940)} · active for 15m`);
  });

  test("a run that cannot start draws no band, and a later good run does", async ($, on) => {
    const logs: string[] = [];
    engine(on, ["not found", read(CALM_20)], logs);
    await start($);
    expect(await band($)).toBe("");
    await turn($);
    expect(await band($)).toBe(`● Calm · rest at ${hm(REST_0940)} · active for 15m`);
    expect(logs).toEqual(["not found"]);
  });

  test("the run that finishes last wins", async ($, on) => {
    let finishFirst: (r: Answer) => void = () => {};
    const first = new Promise<Answer>((resolve) => {
      finishFirst = resolve;
    });
    engine(on, [read("2026-09-18T15:04:30.000Z"), first, read("2026-09-18T15:05:30.000Z")]);
    await start($);
    await turnOnly($);
    await turn($);
    expect(await band($)).toBe(`● Warming · 5 sessions · rest at ${hm(REST_1541)} · active for 10m`);
    finishFirst({ exitCode: 0, stdout: recorded("2026-09-18T15:04:30.000Z") });
    await clock.advance(0);
    expect(await band($)).toBe(`● Calm · 4 sessions · rest at ${hm(REST_1541)} · active for 5m`);
  });

  test("a run that never ends does not hold the turn", async ($, on) => {
    engine(on, [read(CALM_20), new Promise<Answer>(() => {})]);
    await start($);
    expect(await turnOnly($)).toEqual({ text: "" });
    expect(await band($)).toBe(`● Calm · rest at ${hm(REST_0940)} · active for 15m`);
  });

  test("a run that hits the timeout logs timeout", async ($, on) => {
    const logs: string[] = [];
    engine(on, ["timeout"], logs);
    await start($);
    await clock.advance(0);
    expect(logs).toEqual(["timeout"]);
  });

  test("never shows or logs stderr or stdout", async ($, on) => {
    const logs: string[] = [];
    engine(on, [{ exitCode: 1, stdout: "my prompt text", stderr: "/Users/secret/path" }], logs);
    await start($);
    for (const text of [await band($), ...logs]) {
      expect(text).not.toContain("/Users/secret");
      expect(text).not.toContain("my prompt");
    }
  });
});

describe("band", () => {
  const FOUR = "2026-09-18T15:04:30.000Z";
  for (const [columns, shown] of [
    [54, "● Calm · 4 sessions · rest at REST · active for 6h35"],
    [53, "● Calm · 4 sessions · rest at REST"],
    [30, "● Calm · rest at REST"],
    [20, "● Calm"],
  ] as const) {
    test(`at ${columns} columns, drops the day, then the alert, then the next slot`, async ($, on) => {
      engine(on, [edited(FOUR, { activeMin: 395 })]);
      await clock.set(Date.parse(FOUR));
      await start($);
      expect(await band($, { bodyColumns: columns })).toBe(shown.replace("REST", hm(REST_1541)));
    });
  }

  test("leaves the day out beside a rest ahead while the total is zero", async ($, on) => {
    engine(on, [edited(CALM_20, { activeMin: 0 })]);
    await start($);
    expect(await band($, { bodyColumns: 80 })).toBe(`● Calm · rest at ${hm(REST_0940)}`);
  });

  test("names the total active for, with no rest ahead", async ($, on) => {
    engine(on, [edited(AFTER, { activeMin: 45 })]);
    await clock.set(Date.parse(AFTER));
    await start($);
    expect(await band($, { bodyColumns: 80 })).toBe("● Calm · active for 45m");
  });

  test("leaves out a zero total", async ($, on) => {
    engine(on, [edited(AFTER, { activeMin: 0 })]);
    await clock.set(Date.parse(AFTER));
    await start($);
    expect(await band($)).toBe("● Calm");
  });

  test("shows today's total, not the streak, with no streak running", async ($, on) => {
    engine(on, [read(AFTER)]);
    await start($);
    expect(await band($)).toBe("● Calm · active for 6h00");
  });

  for (const [asOf, shown] of [
    ["2026-09-14T12:02:30.000Z", "3h05"],
    ["2026-09-14T09:04:30.000Z", "5m"],
  ] as const) {
    test(`formats active for ${shown} once the rest is spent`, async ($, on) => {
      engine(on, [read(asOf)], [], [], { spent: REST_0940 });
      await start($);
      expect(await band($)).toBe(`● Calm · active for ${shown}`);
    });
  }

  test("at 120 columns, the level and the rest time", async ($, on) => {
    engine(on, [read(CALM_20)]);
    await start($);
    expect(await band($, { bodyColumns: 120 })).toBe(`● Calm · rest at ${hm(REST_0940)} · active for 15m`);
  });

  // HEATING_20: index and peak 74, 25 minutes today.
  for (const columns of [40, 49, 50, 120]) {
    test(`no index or peak at ${columns} columns`, async ($, on) => {
      engine(on, [read(HEATING_20)]);
      await start($);
      const text = await band($, { bodyColumns: columns });
      for (const gone of ["74", "peak"]) expect(text).not.toContain(gone);
    });
  }

  test("an override this week adds nothing to the band", async ($, on) => {
    engine(on, [read(CALM_20)], [], [], { overrides: [{ at: Date.parse(CALM_20) - 60 * 60_000, reason: "prod is down" }] });
    await start($);
    expect(await band($, { bodyColumns: 120 })).toBe(`● Calm · rest at ${hm(REST_0940)} · active for 15m`);
  });

  for (const surface of SURFACES) {
    test(`at 40 columns, a spent streak keeps the day (${surface})`, async ($, on) => {
      engine(on, [read(CALM_20)], [], [], { spent: REST_0940 });
      await start($);
      expect(await band($, { bodyColumns: 40 }, surface)).toBe("● Calm · active for 15m");
    });

    test(`no band for a day with no work (${surface})`, async ($, on) => {
      engine(on, [read(EMPTY_DAY)]);
      await start($);
      expect(await band($, {}, surface)).toBe("");
    });
  }

  test("no band before a reading", async ($, on) => {
    engine(on, []);
    expect(await band($)).toBe("");
  });

  test("no band under a survey", async ($, on) => {
    engine(on, [read(CALM_20)]);
    await start($);
    const texts = await (await mount($, { hasSurvey: true })).findAll({ type: "Text" });
    expect(texts.map((t) => t.text)).toEqual([ENGINE_BAND]);
  });

  for (const surface of SURFACES) {
    test(`a band while Calm with no streak (${surface})`, async ($, on) => {
      engine(on, [read(AFTER)]);
      await start($);
      expect(await band($, {}, surface)).toBe("● Calm · active for 6h00");
    });
  }

  for (const [level, color, asOf] of [
    ["Calm", "success", CALM_37],
    ["Warming", "warning", WARMING_10],
    ["Heating", "#ff8700", HEATING_20],
    ["Fried", "red", FRIED],
  ] as const) {
    test(`${level} is ${color}`, async ($, on) => {
      engine(on, [read(asOf)]);
      await start($);
      const ui = await mount($);
      expect(await ui.find({ type: "Text", text: `● ${level}` })).toMatchObject({ props: { color } });
    });
  }

  test("only the level is coloured; the rest of the line is dim", async ($, on) => {
    engine(on, [read(HEATING_20)]);
    await start($);
    const ui = await mount($);
    expect(await ui.find({ type: "Text", text: "● Heating" })).toMatchObject({ props: { color: "#ff8700" } });
    const tail = await ui.find({ type: "Text", text: ` · 5 sessions · rest at ${hm(REST_1541)}` });
    expect(tail).toMatchObject({ props: { dimColor: true } });
    expect(tail?.props).not.toHaveProperty("color");
  });
});

describe("/cogload", () => {
  for (const [part, metrics, phrase] of [
    ["parallel", { sessions: 5 }, "5 sessions at once"],
    ["pace", { prompts: 32 }, "32 prompts"],
    ["supervision", { decisions: 16, contextSwitches: 13 }, "16 decisions and 13 context switches"],
    ["reading", { outputTokens: 81_400 }, "81k output tokens"],
    ["streak", { streakMin: 57 }, "a 57m streak"],
    ["late", { lateNight: true }, "late at night"],
  ] as const) {
    test(`${part} alone at its cap`, async ($, on) => {
      expect(await explain($, on, { stdout: today(metrics, { capped: [part] }) })).toBe(`Heating 80 this hour, at the cap: ${phrase}.`);
    });
  }

  test("names the parts in capped, in cogload's order", async ($, on) => {
    const stdout = today(
      { prompts: 32, decisions: 16, contextSwitches: 13, streakMin: 57 },
      { capped: ["streak", "pace", "supervision"], parts: { ...NO_PARTS, streak: 10, pace: 15, supervision: 30 } },
    );
    expect(await explain($, on, { stdout })).toBe("Heating 80 this hour, at the cap: a 57m streak, 32 prompts, 16 decisions and 13 context switches.");
  });

  test("with none capped, cogload's top part", async ($, on) => {
    const stdout = today(
      { sessions: 4, outputTokens: 40_000 },
      { index: 45, level: "Warming", top: "reading", parts: { ...NO_PARTS, parallel: 18.8, reading: 2 } },
    );
    expect(await explain($, on, { stdout })).toBe("Warming 45 this hour, mostly 40k output tokens.");
  });

  test("a score cooled to 0 names no part", async ($, on) => {
    const stdout = today({ prompts: 16, contextSwitches: 15 }, { index: 0, level: "Calm", top: "supervision", parts: NO_PARTS });
    expect(await explain($, on, { stdout })).toBe("Calm 0 this hour: you have been away.");
  });

  test("quotes live's streak as cogload counts it", async ($, on) => {
    const presence = { lastAt: "2026-10-03T09:58:30.000Z", streakStartAt: "2026-10-03T09:11:30.000Z" };
    const stdout = today({ streakMin: 9 }, { capped: ["streak"] }).replace('"presence":null', `"presence":${JSON.stringify(presence)}`);
    expect(await explain($, on, { stdout })).toBe("Heating 80 this hour, at the cap: a 9m streak.");
  });

  test("a score without capped is an older cogload", async ($, on) => {
    const stdout = today({}).replace(',"capped":[],"top":"supervision"', "");
    expect(await explain($, on, { stdout }, { rests: [FRIDAY - DAY_MS] })).toBe(OLDER);
  });

  test("no live hour", async ($, on) => {
    expect(await explain($, on, { stdout: today(null) })).toBe("Nothing scored this hour.");
  });

  test("a live hour with no score", async ($, on) => {
    expect(
      await explain($, on, {
        stdout: today(null).replace('"live":null', `"live":${JSON.stringify({ ...METRICS, score: null })}`),
      }),
    ).toBe("Nothing scored this hour.");
  });

  test("the week's rests taken and skipped, with the reason", async ($, on) => {
    const text = await explain(
      $,
      on,
      { stdout: today(null) },
      {
        rests: [FRIDAY - 8 * DAY_MS, FRIDAY - 2 * DAY_MS, FRIDAY - DAY_MS],
        overrides: [
          { at: FRIDAY - 8 * DAY_MS + 60_000, reason: "old one here" },
          { at: FRIDAY - DAY_MS + 5 * 60_000, reason: "prod is down, fixing it" },
        ],
      },
    );
    expect(text).toBe('Nothing scored this hour.\nThis week: 1 rest taken, 1 skipped (last: "prod is down, fixing it"), 4 skips left.');
  });

  test("an override whose rest fell out of the week leaves the rests taken alone", async ($, on) => {
    const text = await explain(
      $,
      on,
      { stdout: today(null) },
      {
        rests: [FRIDAY - 7 * DAY_MS - 5 * 60_000, FRIDAY - DAY_MS],
        overrides: [{ at: FRIDAY - 7 * DAY_MS + 60_000, reason: "prod is down" }],
      },
    );
    expect(text).toBe("Nothing scored this hour.\nThis week: 1 rest taken, 5 skips left.");
  });

  test("two overrides quote the newest reason", async ($, on) => {
    const text = await explain(
      $,
      on,
      { stdout: today(null) },
      {
        rests: [FRIDAY - 3 * DAY_MS - 60_000, FRIDAY - DAY_MS - 60_000],
        overrides: [
          { at: FRIDAY - 3 * DAY_MS, reason: "deploy went wrong" },
          { at: FRIDAY - DAY_MS, reason: "prod is down" },
        ],
      },
    );
    expect(text).toBe('Nothing scored this hour.\nThis week: 0 rests taken, 2 skipped (last: "prod is down"), 3 skips left.');
  });

  test("the week starts Monday: a rest on Sunday is last week", async ($, on) => {
    const text = await explain($, on, { stdout: today(null) }, { rests: [MONDAY - 12 * HOUR, FRIDAY - DAY_MS] });
    expect(text).toBe("Nothing scored this hour.\nThis week: 1 rest taken, 5 skips left.");
  });

  test("a Sunday rest skipped on Monday counts the skip alone", async ($, on) => {
    const text = await explain($, on, { stdout: today(null) }, { rests: [MONDAY - 5 * 60_000], overrides: [{ at: MONDAY + 60_000, reason: "prod is down" }] });
    expect(text).toBe('Nothing scored this hour.\nThis week: 0 rests taken, 1 skipped (last: "prod is down"), 4 skips left.');
  });

  test("a Sunday rest whose queued prompt went on Monday counts the send alone", async ($, on) => {
    const text = await explain($, on, { stdout: today(null) }, { rests: [MONDAY - 5 * 60_000], queueSends: [MONDAY + 5 * 60_000] });
    expect(text).toBe("Nothing scored this hour.\nThis week: 0 rests taken, 1 queued prompt sent, 5 skips left.");
  });

  test("no rests or overrides, one line", async ($, on) => {
    expect(await explain($, on, { stdout: today(null) }, { rests: [FRIDAY - 8 * DAY_MS] })).toBe("Nothing scored this hour.");
  });

  test("without cogload, the missing text", async ($, on) => {
    expect(await explain($, on, "not found")).toBe(MISSING);
  });

  for (const [what, run] of [
    ["exits 1", { exitCode: 1, stdout: today(null), stderr: "/Users/secret/path" }],
    ["prints what does not parse", { stdout: "{" }],
    ["times out", "timeout"],
  ] as const) {
    test(`a run that ${what} gives no reading`, async ($, on) => {
      expect(await explain($, on, run)).toBe("cogload gave no reading.");
    });
  }

  test("/cogload is registered", async ($, on) => {
    engine(on, [read(CALM_20)]);
    await start($);
    expect(commands).toContain("cogload");
  });
});

describe("first meeting", () => {
  test("the first session.start shows the welcome toast; a second one does not", async ($, on) => {
    const toasts: string[] = [];
    engine(on, [read(CALM_20), read(CALM_20)], [], toasts);
    await start($);
    expect(toasts).toEqual([WELCOME]);
    await start($);
    expect(toasts).toEqual([WELCOME]);
  });

  test("without cogload, the missing toast shows 2.1 s after the welcome, not with it", async ($, on) => {
    const toasts: string[] = [];
    engine(on, ["not found"], [], toasts);
    await start($);
    expect(toasts).toEqual([WELCOME]);
    await clock.advance(2099);
    expect(toasts).toEqual([WELCOME]);
    await clock.advance(1);
    expect(toasts).toEqual([WELCOME, MISSING]);
  });

  test("a rest starting right after the welcome shows its toast 2.1 s later", async ($, on) => {
    const toasts: string[] = [];
    engine(on, [read(CALM_DUE)], [], toasts);
    await start($);
    expect(toasts).toEqual([WELCOME]);
    await clock.advance(2099);
    expect(toasts).toEqual([WELCOME]);
    await clock.advance(1);
    expect(toasts).toEqual([WELCOME, `Rest until ${hhmm(NOW + REST_MS)}. Streak 41m, Calm 14. Press Enter now to send when it ends.`]);
  });

  test("a run that cannot start shows the missing toast once, and a good run does not reset it", async ($, on) => {
    const toasts: string[] = [];
    engine(on, ["not found", read(CALM_20), "not found"], [], toasts, { welcomed: true });
    await start($);
    expect(toasts).toEqual([MISSING]);
    await turn($);
    await turn($);
    expect(toasts).toEqual([MISSING]);
  });

  test("a status line without restAt shows the older text once and no band", async ($, on) => {
    const toasts: string[] = [];
    const old = JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(recorded(CALM_20))).filter(([k]) => k !== "restAt" && k !== "restMin")));
    engine(on, [{ stdout: old }, { stdout: old }], [], toasts, { welcomed: true });
    await start($);
    await turn($);
    expect(toasts).toEqual([OLDER]);
    expect(await band($)).toBe("");
  });

  for (const [what, run] of [
    ["exits 1", { exitCode: 1 }],
    ["times out", "timeout"],
  ] as const) {
    test(`a run that ${what} shows no missing toast`, async ($, on) => {
      const toasts: string[] = [];
      engine(on, [run], [], toasts, { welcomed: true });
      await start($);
      await clock.advance(0);
      expect(toasts).toEqual([]);
    });
  }
});

describe("every minute", () => {
  test("a streak that reaches 40 minutes between turns starts a rest", async ($, on) => {
    const toasts: string[] = [];
    engine(on, [live("2026-09-14T09:39:30.000Z")], [], toasts, { welcomed: true });
    await start($);
    expect(await typed($, "first")).toEqual({ text: "first" });
    await clock.advance(60_000);
    expect(toasts).toHaveLength(1);
    expect(await typed($, "next")).toEqual(DROP(NOW + 60_000 + REST_MS));
  });

  test("the band counts down the rest", async ($, on) => {
    engine(on, [live(CALM_DUE)]);
    await start($);
    expect(await band($)).toBe(`● Calm · rest until ${hhmm(NOW + REST_MS)} (10 min) · active for 45m`);
    await clock.advance(3 * 60_000);
    expect(await band($)).toBe(`● Calm · rest until ${hhmm(NOW + REST_MS)} (7 min) · active for 45m`);
  });

  test("the band drops the rest once it is over", async ($, on) => {
    engine(on, [live(CALM_DUE)]);
    await start($);
    await clock.advance(REST_MS + 60_000);
    expect(await band($)).not.toContain("rest until");
  });

  test("a tick takes a reading under a minute old instead of running cogload", async ($, on) => {
    engine(on, [live(CALM_20)]);
    await start($);
    await clock.advance(30_000);
    await turn($);
    expect(runCount).toBe(2);
    await clock.advance(30_000);
    expect(runCount).toBe(2);
    await clock.advance(60_000);
    expect(runCount).toBe(3);
  });

  test("a tick runs cogload when no reading is stored", async ($, on) => {
    engine(on, ["not found", live(CALM_20)]);
    await start($);
    expect(runCount).toBe(1);
    await clock.advance(60_000);
    expect(runCount).toBe(2);
  });

  test("a second session.start keeps one minute timer", async ($, on) => {
    engine(on, ["not found", "not found", "not found"]);
    await start($);
    await start($);
    expect(runCount).toBe(2);
    await clock.advance(60_000);
    expect(runCount).toBe(3);
  });
});

describe("decisions this hour", () => {
  const DECIDED = (n: number) => `${n} decisions this hour. Batch the questions, or let one agent wait.`;
  const FRI_3 = "2026-09-18T15:03:30.000Z";
  const FRI_4 = "2026-09-18T15:04:30.000Z";
  const SESSIONS_4 = "4 active sessions in 30 min, 2 with one action. Finish this one before the next.";
  const decided = (toasts: string[]) => toasts.filter((text) => text.includes("decisions this hour"));
  const setup = (on: On, runs: Run[], store: Record<string, unknown> = {}) => {
    const toasts: string[] = [];
    store.welcomed = true;
    engine(on, runs, [], toasts, store);
    return toasts;
  };

  for (const [name, decisions, prompts, expected] of [
    ["12 with a fresh prompt", 12, true, [DECIDED(12)]],
    ["11 with a fresh prompt", 11, true, []],
    ["12 with no prompt", 12, false, []],
  ] as const) {
    test(`a reading of ${name}: ${expected.length} toasts in three minutes`, async ($, on) => {
      const store: Record<string, unknown> = {};
      const toasts = setup(on, [live(FRI_3, { decisions })], store);
      await start($);
      if (prompts) await typed($, "plan");
      await clock.advance(3 * 60_000);
      expect(decided(toasts)).toEqual([...expected]);
      expect(typeof store.decisionsToastAt).toBe(expected.length === 0 ? "undefined" : "number");
    });
  }

  // The prompt goes two seconds before the minute; the read after it is the toast's reading.
  for (const [minutesAgo, expected] of [
    [59, []],
    [60, [DECIDED(12)]],
  ] as const) {
    test(`the last toast ${minutesAgo} minutes before the reading: ${expected.length} toasts`, async ($, on) => {
      const toasts = setup(on, [live(FRI_3, { decisions: 12 })], { decisionsToastAt: Date.parse(FRI_3) + 60_000 - minutesAgo * 60_000 });
      await start($);
      await clock.advance(58_000);
      await typed($, "plan");
      await clock.advance(2_000);
      expect(decided(toasts)).toEqual([...expected]);
    });
  }

  test("a toast another session claims first is not shown here", async ($, on) => {
    const toasts = setup(on, [live(FRI_3, { decisions: 12 })]);
    await start($);
    rivals.set("decisionsToastAt", () => NOW + 1_000);
    await typed($, "plan");
    await clock.advance(3 * 60_000);
    expect(decided(toasts)).toEqual([]);
  });

  test("a reading of 12 six minutes old toasts nothing", async ($, on) => {
    const toasts = setup(on, [live(FRI_3, { decisions: 12, asOf: "2026-09-18T14:57:30.000Z" })]);
    await start($);
    await typed($, "plan");
    await clock.advance(3 * 60_000);
    expect(decided(toasts)).toEqual([]);
  });

  test("a line without decisions still starts a due rest", async ($, on) => {
    const toasts = setup(on, [live(CALM_DUE, { decisions: undefined })]);
    await start($);
    expect(toasts).toEqual([`Rest until ${hhmm(NOW + REST_MS)}. Streak 41m, Calm 14. Press Enter now to send when it ends.`]);
  });

  test("a line without decisions still shows the sessions warning", async ($, on) => {
    const toasts = setup(on, [live(FRI_4, { decisions: undefined })]);
    await start($);
    await typed($, "plan");
    await clock.advance(3 * 60_000);
    expect(toasts).toEqual([SESSIONS_4]);
  });

  test("one prompt at four sessions and 12 decisions shows both toasts, decisions first", async ($, on) => {
    const toasts = setup(on, [live(FRI_4, { decisions: 12 })]);
    await start($);
    await typed($, "plan");
    await clock.advance(2_000);
    expect(toasts).toEqual([DECIDED(12)]);
    await clock.advance(2_100);
    expect(toasts).toEqual([DECIDED(12), SESSIONS_4]);
  });

  test("a toast shown at once and one held for the gap each stay 10 s", async ($, on) => {
    setup(on, [live(FRI_4, { decisions: 12 })]);
    await start($);
    await typed($, "plan");
    await clock.advance(4_100);
    expect(toastTimeouts).toEqual([10_000, 10_000]);
  });

  test("a prompt at four sessions and 11 decisions, then a reading of 12 a minute later, toasts the decisions", async ($, on) => {
    // 11 until the minute after the prompt, 12 from then on.
    const rising: Live = Object.assign(() => edited(FRI_4, { decisions: clock.now() < Date.parse(FRI_4) + 60_000 ? 11 : 12 }), { from: FRI_4 });
    const toasts = setup(on, [rising]);
    await start($);
    await typed($, "plan");
    await clock.advance(2_000);
    expect(toasts).toEqual([SESSIONS_4]);
    await clock.advance(58_000);
    expect(toasts).toEqual([SESSIONS_4, DECIDED(12)]);
  });

  test("an old session's reading without decisions, stored just before the minute, does not stop a reading of 12", async ($, on) => {
    // The sessions latch is spent, so no read follows the prompt: the toast waits for the minute's reading.
    const store: Record<string, unknown> = { overToastAt: Date.parse(FRI_3) - 10 * 60_000 };
    const toasts = setup(on, [live(FRI_3, { decisions: 12 })], store);
    await start($);
    await typed($, "plan");
    await clock.advance(50_000);
    const { decisions: _, ...old } = JSON.parse(recorded(FRI_3));
    store.statusReading = { ...old, asOf: iso(clock.now()) };
    await clock.advance(10_000);
    expect(decided(toasts)).toEqual([DECIDED(12)]);
  });
});

describe("a stale reading", () => {
  const failing = (n: number) => Array.from({ length: n }, () => ({ exitCode: 1 }));

  test("while cogload fails, the band draws at 4 minutes and is empty from the tick at 5", async ($, on) => {
    engine(on, [read(CALM_20), ...failing(10)]);
    await start($);
    await clock.advance(4 * 60_000);
    expect(await band($)).toBe(`● Calm · rest at ${hm(REST_0940)} · active for 15m`);
    await clock.advance(60_000);
    expect(await band($)).toBe("");
  });

  test("after it clears, the next good reading draws the band", async ($, on) => {
    engine(on, [read(CALM_20), ...failing(6), live(CALM_20)]);
    await start($);
    await clock.advance(6 * 60_000);
    expect(await band($)).toBe("");
    await clock.advance(60_000);
    expect(await band($)).toBe(`● Calm · rest at ${hm(REST_0940)} · active for 25m`);
  });

  test("a rest keeps holding prompts after its reading clears", async ($, on) => {
    engine(on, [read(CALM_DUE), ...failing(10)]);
    await start($);
    await clock.advance(5 * 60_000);
    expect(await band($)).toBe("");
    expect(await typed($, "next")).toEqual(DROP(NOW + REST_MS));
  });
});
describe("away", () => {
  const MIN = 60_000;
  // cogload's own line, taken now.
  const now =
    (at: string, fields: Record<string, unknown> = {}): Run =>
    () =>
      edited(at, { asOf: iso(clock.now()), ...fields });
  const open = async ($: Engine, on: On, run: Run, store: Record<string, unknown> = {}) => {
    engine(on, [run], [], [], { welcomed: true, ...store });
    on("command.run", () => ({ text: "" }));
    on("classic.Interrupt", () => ({}));
    on("classic.PostToolUse", () => ({}));
    await clock.set(Date.parse(AFTER));
    await start($);
    expect(runCount).toBe(1);
  };

  test("with an index and a streak of 0, only the fourth minute's tick runs cogload", async ($, on) => {
    await open($, on, now(AFTER, { index: 20, streakMin: 0 }));
    await clock.advance(3 * MIN);
    expect(runCount).toBe(1);
    expect(await band($)).toBe("● Calm · active for 6h00");
    await clock.advance(MIN);
    expect(runCount).toBe(2);
  });

  test("one failed run after a reused reading keeps the band", async ($, on) => {
    const good = now(AFTER, { index: 20, streakMin: 0 }) as () => Partial<Answer>;
    await open($, on, () => (runCount === 2 ? { exitCode: 1 } : good()));
    for (let minute = 1; minute <= 6; minute++) {
      await clock.advance(MIN);
      expect(await band($)).toBe("● Calm · active for 6h00");
    }
    expect(runCount).toBe(3);
  });

  test("with a streak of 1, each tick runs cogload", async ($, on) => {
    await open($, on, now(AFTER, { index: 20, streakMin: 1 }));
    await clock.advance(4 * MIN);
    expect(runCount).toBe(5);
  });

  test("a Fried reading is a minute old at most", async ($, on) => {
    await open($, on, now(FRIED, { level: "Fried", index: 80, streakMin: 0, restAt: null }));
    await clock.advance(4 * MIN);
    expect(runCount).toBe(5);
  });

  test("with no index and no turn, an hour of ticks runs nothing", async ($, on) => {
    await open($, on, now(EMPTY_DAY, { index: null, streakMin: 0 }));
    await clock.advance(HOUR);
    expect(runCount).toBe(1);
    expect(await band($)).toBe("");
  });

  test("with no index and a turn running, each tick runs cogload", async ($, on) => {
    await open($, on, now(EMPTY_DAY, { index: null, streakMin: 0 }));
    await turnStart($);
    await clock.advance(4 * MIN);
    expect(runCount).toBe(5);
  });

  test("yesterday's reading with no index runs nothing and draws nothing", async ($, on) => {
    const store: Record<string, unknown> = {};
    engine(on, [now(EMPTY_DAY, { index: null })], [], [], store);
    await clock.set(Date.parse(EMPTY_DAY) + DAY_MS);
    await start($);
    store.liveReading = JSON.parse(recorded(EMPTY_DAY));
    await clock.advance(5 * MIN);
    expect(runCount).toBe(1);
    expect(await band($)).toBe("");
  });

  test("a turn that ends on a reading with an index runs nothing, and one after 3.5 minutes runs", async ($, on) => {
    await open($, on, now(AFTER, { index: 20, streakMin: 0 }));
    await clock.advance(2 * MIN);
    await turnStart($);
    await turn($);
    expect(runCount).toBe(1);
    await clock.advance(MIN + 45_000);
    await turn($);
    expect(runCount).toBe(2);
  });

  test("a turn that ends on a reading without an index runs cogload", async ($, on) => {
    await open($, on, now(EMPTY_DAY, { index: null, streakMin: 0 }));
    await clock.advance(2 * MIN);
    await turnStart($);
    await turn($);
    expect(runCount).toBe(2);
  });

  const command = ($: Engine, name: string, kind: "composer" | "bridge" | "plugin") =>
    $.command.run({
      command: name,
      args: "",
      origin: kind === "plugin" ? { kind, name: "other" } : { kind },
      presentation: { isFullscreen: false, columns: 100 },
    });
  // Claude Code 2.1.358 raises these for a person's `!true` (unclassified) and for a command a plugin runs.
  const commandRow = ($: Engine, kind: "unclassified" | "plugin") =>
    $.session.append({
      message: { type: "user", role: "user", content: [{ type: "text", text: "<bash-input>true</bash-input>" }] },
      door: "command",
      origin: kind === "plugin" ? { kind, name: "other" } : { kind },
      uuid: "row",
    });
  const answered = ($: Engine, tool: string) => $.classic.PostToolUse({ tool_name: tool, tool_input: {}, tool_response: {}, tool_use_id: "use" });
  const interrupted = ($: Engine, source: "user" | "system" | "session", reason: "stop" | "permission_denied") => $.classic.Interrupt({ source, reason });

  const ACTS: Record<string, ($: Engine) => Promise<unknown>> = {
    "a typed prompt": ($) => typed($, "back"),
    "a Remote Control prompt": ($) => typed($, "back", "bridge"),
    "/cogload": ($) => cogload($),
    "a built-in command": ($) => command($, "clear", "composer"),
    "a command through Remote Control": ($) => command($, "clear", "bridge"),
    "a ! shell command": ($) => commandRow($, "unclassified"),
    "an interrupt": ($) => interrupted($, "user", "stop"),
    "a rejected tool call": ($) => interrupted($, "user", "permission_denied"),
    "an answer to a question": ($) => answered($, "AskUserQuestion"),
    "an answer to a plan": ($) => answered($, "ExitPlanMode"),
  };
  // The sessions latch is spent, so no read follows a prompt itself.
  const anHourAway = async ($: Engine, on: On, index: number | null) => {
    await open($, on, now(index === null ? EMPTY_DAY : AFTER, { index, streakMin: 0 }), { overToastAt: Date.parse(AFTER) + HOUR });
    await clock.advance(HOUR + 50_000);
    return runCount;
  };

  for (const [what, act] of Object.entries(ACTS)) {
    for (const index of [20, null]) {
      test(`after an hour away with index ${index}, ${what} brings a run at the next tick, and at the one after`, async ($, on) => {
        const runs = await anHourAway($, on, index);
        await act($);
        await clock.advance(10_000);
        expect(runCount).toBe(runs + 1);
        await clock.advance(MIN);
        expect(runCount).toBe(runs + 2);
      });
    }
  }

  const MACHINE: Record<string, ($: Engine) => Promise<unknown>> = {
    "a command a plugin runs": ($) => command($, "clear", "plugin"),
    "the row of a command a plugin runs": ($) => commandRow($, "plugin"),
    "a turn a program stops": ($) => interrupted($, "system", "stop"),
    "an agent's Bash call": ($) => answered($, "Bash"),
  };
  for (const [what, act] of Object.entries(MACHINE)) {
    test(`${what} does not end the absence`, async ($, on) => {
      const runs = await anHourAway($, on, null);
      await act($);
      await clock.advance(10_000 + MIN);
      expect(runCount).toBe(runs);
    });
  }

  test("ten minutes after a prompt that left no streak, the ticks slow down", async ($, on) => {
    await open($, on, now(AFTER, { index: 20, streakMin: 0 }));
    await typed($, "one");
    await clock.advance(11 * MIN);
    const runs = runCount;
    await clock.advance(3 * MIN);
    expect(runCount).toBe(runs);
  });

  test("another session's reading with a streak is taken at the next tick, and the runs go on each minute", async ($, on) => {
    const store: Record<string, unknown> = {};
    engine(on, [now(EMPTY_DAY, { index: null })], [], [], store);
    await clock.set(Date.parse(AFTER));
    await start($);
    await clock.advance(HOUR + 30_000);
    expect(runCount).toBe(1);
    store.liveReading = JSON.parse(edited(CALM_20, { asOf: iso(clock.now()), restAt: null }).stdout ?? "");
    await clock.advance(30_000);
    expect(runCount).toBe(1);
    expect(await band($)).toBe("● Calm · active for 15m");
    await clock.advance(MIN);
    expect(runCount).toBe(2);
  });
});

describe("cogload in ~/.bun/bin", () => {
  test("without cogload on the PATH, the band draws from ~/.bun/bin", async ($, on) => {
    const logs: string[] = [];
    const toasts: string[] = [];
    engine(on, ["not found"], logs, toasts, { welcomed: true });
    rig.binRuns = [read(CALM_20)];
    await start($);
    const text = await band($);
    expectNoHome([text]);
    expect(text).toBe(`● Calm · rest at ${hm(REST_0940)} · active for 15m`);
    expect(calls).toEqual([STATUS, [BIN, "status"]]);
    expect(toasts).toEqual([]);
    expect(logs).toEqual([]);
  });

  for (const [what, env, path] of [
    ["set", { HOME, PATH: "/usr/bin:/bin" }, `${HOME}/.bun/bin:/usr/bin:/bin`],
    ["unset", { HOME }, `${HOME}/.bun/bin`],
    ["empty", { HOME, PATH: "" }, `${HOME}/.bun/bin`],
  ] as const) {
    test(`with PATH ${what}, the fallback runs with PATH ${path}`, async ($, on) => {
      engine(on, ["not found"], [], [], { welcomed: true }, env);
      rig.binRuns = [read(CALM_20)];
      await start($);
      expect(paths).toEqual([undefined, path]);
    });
  }

  test("without cogload on the PATH, /cogload reads from ~/.bun/bin", async ($, on) => {
    const logs: string[] = [];
    const toasts: string[] = [];
    engine(on, [read(HEATING_20)], logs, toasts, { welcomed: true, rests: [FRIDAY - DAY_MS] });
    rig.todayRuns = ["not found"];
    rig.binRuns = [{ stdout: today({ sessions: 5 }, { capped: ["parallel"] }) }];
    await start($);
    const text = await cogload($);
    expectNoHome([text, ...logs, ...toasts]);
    expect(text).toBe("Heating 80 this hour, at the cap: 5 sessions at once.\nThis week: 1 rest taken, 5 skips left.");
    expect(calls).toEqual([STATUS, TODAY, [BIN, "today", "--json"]]);
  });

  for (const [what, env, tried] of [
    ["missing from both", { HOME }, [STATUS, [BIN, "status"], TODAY, [BIN, "today", "--json"]]],
    ["missing with HOME unset", {}, [STATUS, TODAY]],
  ] as const) {
    test(`cogload ${what}: the missing toast once and the missing text`, async ($, on) => {
      const logs: string[] = [];
      const toasts: string[] = [];
      engine(on, ["not found"], logs, toasts, { welcomed: true }, env);
      await start($);
      const text = await cogload($);
      expectNoHome([text, ...logs, ...toasts]);
      expect(calls).toEqual(tried);
      expect(toasts).toEqual([MISSING]);
      expect(text).toBe(MISSING);
      expect(logs).toEqual(["not found"]);
    });
  }

  for (const [failure, run] of [
    ["timeout", "timeout"],
    ["exit 1", { exitCode: 1 }],
    ["bad line", { stdout: "{" }],
  ] as const) {
    test(`a cogload that gives ${failure} is not tried again in ~/.bun/bin`, async ($, on) => {
      const logs: string[] = [];
      const toasts: string[] = [];
      engine(on, [run], logs, toasts, { welcomed: true });
      rig.binRuns = [read(CALM_20)];
      await start($);
      await clock.advance(0);
      const text = await band($);
      expectNoHome([text, ...logs, ...toasts]);
      expect(calls).toEqual([STATUS]);
      expect(text).toBe("");
      expect(logs).toEqual([failure]);
    });
  }
});
