import type { On } from "claude-code";
import { describe, expect, test } from "claude-code/testing";
import type { Engine } from "claude-code/testing";
import {
  DAY_MS,
  iso,
  recorded,
  read,
  edited,
  live,
  CALM_20,
  CALM_37,
  CALM_DUE,
  CALM_45,
  FRIED,
  WARMING_10,
  HEATING_20,
  HEATING_37,
  FIRST_DUE,
  NOW,
  clock,
  runCount,
  commands,
  rests,
  notes,
  rivals,
  engine,
  start,
  turn,
  band,
  REST_MS,
  hhmm,
  hm,
  REST_0940,
  REST_1541,
  PHRASES,
  DROP,
  SHORT,
  QUEUED,
  PAST,
  LIFTED,
  cogload,
  typed,
  TUESDAY_20,
  TUESDAY_DUE,
  TUESDAY,
  MONDAY,
  HOUR,
  skipsAt,
  FIVE,
  EMPTY,
  rig,
} from "./engine";

describe("rest", () => {
  test("a 40-minute streak starts a rest of ten minutes, with one toast", async ($, on) => {
    const toasts: string[] = [];
    engine(on, [read(CALM_DUE)], [], toasts, { welcomed: true });
    await start($);
    expect(await typed($, "next")).toEqual(DROP(NOW + REST_MS));
    expect(toasts).toEqual([`Rest until ${hhmm(NOW + REST_MS)}. Streak 41m, Calm 14. Press Enter now to send when it ends.`]);
  });

  test("a started rest raises one system notification with the toast's text", async ($, on) => {
    engine(on, [read(CALM_DUE)], [], [], { welcomed: true });
    await start($);
    await clock.advance(60_000);
    expect(notes).toEqual([`Rest until ${hhmm(NOW + REST_MS)}. Streak 41m, Calm 14. Press Enter now to send when it ends.`]);
  });

  test("a refused notification still leaves the band on the rest's reading", async ($, on) => {
    engine(on, [read(CALM_DUE)], [], [], { welcomed: true });
    rig.notifyDeny = "notifications are off";
    await start($);
    expect(await band($)).toBe(`● Calm · rest until ${hhmm(NOW + REST_MS)} (10 min) · active for 45m`);
  });

  test("a rest starts when asOf reaches restAt", async ($, on) => {
    engine(on, [read(REST_0940)]);
    await start($);
    expect(await typed($, "next")).toEqual(DROP(NOW + REST_MS));
  });

  // cogload's streak reaches 40 minutes at restAt; these move restAt away from it.
  test("a rest starts when asOf reaches restAt on a 20-minute streak", async ($, on) => {
    engine(on, [edited(CALM_20, { restAt: CALM_20 })]);
    await clock.set(Date.parse(CALM_20));
    await start($);
    expect(await typed($, "next")).toEqual(DROP(NOW + REST_MS));
  });

  test("a rest does not start a minute before restAt on a 45-minute streak", async ($, on) => {
    const toasts: string[] = [];
    engine(on, [edited(CALM_45, { restAt: "2026-09-14T09:45:30.000Z" })], [], toasts, { welcomed: true });
    await clock.set(Date.parse(CALM_45));
    await start($);
    expect(await typed($, "next")).toEqual({ text: "next" });
    expect(toasts).toEqual([]);
  });

  test("a rest does not start a minute before restAt", async ($, on) => {
    const toasts: string[] = [];
    engine(on, [read("2026-09-14T09:39:00.000Z")], [], toasts, { welcomed: true });
    await start($);
    expect(await typed($, "next")).toEqual({ text: "next" });
    expect(toasts).toEqual([]);
  });

  // cogload prints restMin 10 so far.
  test("a rest lasts restMin minutes", async ($, on) => {
    engine(on, [edited(CALM_DUE, { restMin: 7 })]);
    await clock.set(Date.parse(CALM_DUE));
    await start($);
    expect(await band($)).toBe(`● Calm · rest until ${hhmm(Date.parse(CALM_DUE) + 7 * 60_000)} (7 min) · active for 45m`);
    await clock.advance(7 * 60_000);
    expect(await typed($, "next")).toEqual({ text: "next" });
  });

  test("the same restAt after a rest starts no second one; the next streak's restAt does", async ($, on) => {
    const toasts: string[] = [];
    engine(on, [live(FIRST_DUE)], [], toasts, { welcomed: true });
    await start($);
    await clock.advance(13 * 60_000);
    expect(toasts).toHaveLength(1);
    expect(await typed($, "go")).toEqual({ text: "go" });
    await clock.set(Date.parse("2026-09-21T10:39:30.000Z"));
    expect(toasts).toHaveLength(1);
    await clock.advance(60_000);
    expect(toasts).toEqual([
      `Rest until ${hhmm(NOW + REST_MS)}. Streak 41m, Calm 17. Press Enter now to send when it ends.`,
      `Rest until ${hm("2026-09-21T10:50:30.000Z")}. Streak 41m, Calm 17. Press Enter now to send when it ends.`,
    ]);
    expect(await typed($, "next")).toEqual(DROP(clock.now() + REST_MS));
  });

  test("a 39-minute Heating streak does not", async ($, on) => {
    const toasts: string[] = [];
    engine(on, [read("2026-09-18T15:39:30.000Z")], [], toasts, { welcomed: true });
    await start($);
    expect(await typed($, "next")).toEqual({ text: "next" });
    expect(toasts).toEqual([]);
  });

  // cogload reads Fried only deep into a streak, past its restAt; Friday's storm stands in for a Fried hour on a fresh streak.
  test("a Fried reading starts a rest before the streak's restAt", async ($, on) => {
    engine(on, [live(HEATING_20, { level: "Fried" })]);
    await start($);
    expect(await typed($, "next")).toEqual(DROP(NOW + REST_MS));
  });

  test("a Fried reading at streak 37 starts the rest with no rest-at time", async ($, on) => {
    engine(on, [live(HEATING_37, { level: "Fried" })]);
    await start($);
    expect(await band($)).toBe(`● Fried · rest until ${hhmm(NOW + REST_MS)} (10 min) · active for 35m`);
  });

  test("each held composer prompt gets when it goes, the next phrase, the minutes left and that it stays in the box", async ($, on) => {
    engine(on, [read(CALM_DUE)]);
    await start($);
    expect(await typed($, "next task")).toEqual({
      drop: `Queued for ${hhmm(NOW + REST_MS)}. Stand up and stretch. 10 min left. ${QUEUED}`,
    });
    await clock.advance(3 * 60_000);
    expect(await typed($, "next task")).toEqual({
      drop: `Queued for ${hhmm(NOW + REST_MS)}. Water, then a window. 7 min left. ${QUEUED}`,
    });
  });

  test("the tenth held prompt starts the phrases over", async ($, on) => {
    engine(on, [read(CALM_DUE)]);
    await start($);
    for (const n of PHRASES.keys()) expect(await typed($, "next")).toEqual(DROP(NOW + REST_MS, { n }));
    expect(await typed($, "next")).toEqual(DROP(NOW + REST_MS));
  });

  test("a bridge prompt goes past the rest with a note for Claude", async ($, on) => {
    engine(on, [read(CALM_DUE)]);
    await start($);
    expect(await typed($, "next task", "bridge")).toEqual({ text: "next task", context: [PAST(NOW + REST_MS)] });
    expect(await typed($, "next")).toEqual(DROP(NOW + REST_MS));
  });

  // Claude Code puts a dropped prompt back in the box itself; a fill on top doubled it (2.1.295).
  for (const [what, prompt] of [
    ["a composer prompt", ($: Engine) => typed($, "next task\nand more")],
    ["a bridge prompt", ($: Engine) => typed($, "next task", "bridge")],
    ["an override", ($: Engine) => typed($, "override: prod is down")],
  ] as const) {
    test(`${what} does not fill the box`, async ($, on) => {
      const fills: string[] = [];
      engine(on, [read(CALM_DUE)]);
      on("prompt.fill", (_$, e) => {
        fills.push(e.text);
        return { isFilled: true };
      });
      await start($);
      await prompt($);
      await clock.advance(0);
      expect(fills).toEqual([]);
    });
  }

  for (const origin of [{ kind: "peer" }, { kind: "task-notification" }, { kind: "scheduled-trigger" }, { kind: "plugin", name: "other" }] as const) {
    test(`a ${origin.kind} prompt during a rest passes`, async ($, on) => {
      engine(on, [read(CALM_DUE)]);
      await start($);
      expect(await $.prompt.submit({ text: "report", wait: false, origin })).toEqual({ text: "report" });
    });
  }

  test("after the rest a prompt passes", async ($, on) => {
    engine(on, [read(CALM_DUE)]);
    await start($);
    await clock.advance(REST_MS + 1000);
    expect(await typed($, "next task")).toEqual({ text: "next task" });
  });

  test("a Fried hour rests once: the next streak inside the hour passes", async ($, on) => {
    const toasts: string[] = [];
    engine(on, [live(FIRST_DUE, { level: "Fried" })], [], toasts, { welcomed: true });
    await start($);
    await clock.set(Date.parse("2026-09-21T10:05:30.000Z"));
    expect(JSON.parse(recorded("2026-09-21T10:05:30.000Z")).restAt).toBe("2026-09-21T10:40:00.000Z");
    expect(toasts).toHaveLength(1);
    expect(await typed($, "next")).toEqual({ text: "next" });
  });

  test("a Fried reading an hour after the last Fried rest rests again", async ($, on) => {
    const toasts: string[] = [];
    engine(on, [live(WARMING_10, { level: "Fried" })], [], toasts, { welcomed: true, friedAt: Date.parse(WARMING_10) - 59 * 60_000 });
    await start($);
    expect(toasts).toHaveLength(0);
    await clock.advance(60_000);
    expect(toasts).toHaveLength(1);
    expect(await typed($, "next")).toEqual(DROP(clock.now() + REST_MS));
  });

  test("a streak that outlives its rest rests again a full streak after that rest ended", async ($, on) => {
    const toasts: string[] = [];
    engine(on, [live(CALM_DUE)], [], toasts, { welcomed: true });
    await start($);
    expect(toasts).toHaveLength(1);
    await clock.advance(REST_MS + 40 * 60_000);
    expect(toasts).toHaveLength(1);
    // At 10:30:45 cogload counts 91 minutes, so the streak before restAt is 40.25 minutes, the time since the rest ended at 09:50:30.
    await clock.advance(15_000);
    await turn($);
    expect(toasts).toHaveLength(2);
    expect(await typed($, "next")).toEqual(DROP(clock.now() + REST_MS));
  });

  test("a streak rests again inside Monday's Fried hour", async ($, on) => {
    const toasts: string[] = [];
    engine(on, [live(FRIED)], [], toasts, { welcomed: true });
    await start($);
    await clock.advance(REST_MS + 40 * 60_000);
    expect(toasts).toHaveLength(1);
    await clock.advance(60_000);
    expect(toasts).toHaveLength(2);
    expect(await typed($, "next")).toEqual(DROP(clock.now() + REST_MS));
  });

  for (const [columns, surface, tail] of [
    [120, "terminal", " · active for 45m"],
    [40, "desktop", ""],
  ] as const) {
    test(`the band says when the rest ends (${columns} columns)`, async ($, on) => {
      engine(on, [read(CALM_DUE)]);
      await start($);
      expect(await band($, { bodyColumns: columns }, surface)).toBe(`● Calm · rest until ${hhmm(NOW + REST_MS)} (10 min)${tail}`);
    });
  }

  test("a rest draws the band while Calm", async ($, on) => {
    engine(on, [read(CALM_45)]);
    await start($);
    expect(await band($)).toBe(`● Calm · rest until ${hhmm(NOW + REST_MS)} (10 min) · active for 45m`);
  });
});

describe("rest at", () => {
  test("a live streak shows when its rest starts, and the time stays put", async ($, on) => {
    engine(on, [live(CALM_20)]);
    await start($);
    const at = `● Calm · rest at ${hm(REST_0940)} · `;
    expect(await band($)).toStartWith(at);
    await clock.advance(60_000);
    expect(await band($)).toStartWith(at);
    await clock.advance(60_000);
    expect(await band($)).toStartWith(at);
  });

  test("streak 37 shows the clock time, not minutes left", async ($, on) => {
    engine(on, [read(CALM_37)]);
    await start($);
    expect(await band($)).toBe(`● Calm · rest at ${hm(REST_0940)} · active for 35m`);
  });

  test("after an override lifts the rest, the streak", async ($, on) => {
    engine(on, [read(CALM_DUE)]);
    await start($);
    expect(await typed($, "override: prod is down, fixing it")).toEqual({
      text: "override: prod is down, fixing it",
      context: [LIFTED],
    });
    expect(await band($)).toBe("● Calm · active for 45m");
  });

  test("at 45 columns, the rest time and the day", async ($, on) => {
    engine(on, [read(CALM_37)]);
    await start($);
    expect(await band($, { bodyColumns: 45 })).toBe(`● Calm · rest at ${hm(REST_0940)} · active for 35m`);
  });

  test("at 45 columns, a spent streak leaves the day alone", async ($, on) => {
    engine(on, [read(CALM_37)], [], [], { spent: REST_0940 });
    await start($);
    expect(await band($, { bodyColumns: 45 })).toBe("● Calm · active for 35m");
  });

  test("draws the band while Heating", async ($, on) => {
    engine(on, [read(HEATING_37)]);
    await start($);
    expect(await band($)).toBe(`● Heating · 5 sessions · rest at ${hm(REST_1541)} · active for 35m`);
  });

  test("none for a streak that already held", async ($, on) => {
    engine(on, [read(CALM_37)], [], [], { spent: REST_0940 });
    await start($);
    expect(await band($)).toBe("● Calm · active for 35m");
  });

  test("a restAt five minutes off the spent one is another streak", async ($, on) => {
    engine(on, [read(CALM_37)], [], [], { spent: iso(Date.parse(REST_0940) - 5 * 60_000) });
    await start($);
    expect(await band($)).toBe(`● Calm · rest at ${hm(REST_0940)} · active for 35m`);
  });

  // At 15:20:30 on a 20-minute streak, 40 minus the streak would say 15:40.
  test("shows restAt as cogload prints it, not the streak's minutes", async ($, on) => {
    engine(on, [read(HEATING_20)]);
    await start($);
    expect(await band($)).toBe(`● Heating · 5 sessions · rest at ${hm(REST_1541)} · active for 25m`);
  });
});

describe("override", () => {
  test("after a held prompt, an override lifts the rest and sends the second line", async ($, on) => {
    engine(on, [read(CALM_DUE)]);
    await start($);
    expect(await typed($, "next")).toEqual(DROP(NOW + REST_MS));
    expect(await typed($, "override: prod is down\nfix the hotfix")).toEqual({ text: "fix the hotfix" });
    expect(await typed($, "next")).toEqual({ text: "next" });
  });

  test("a reason of three words lifts the rest and sends the rest of the prompt", async ($, on) => {
    engine(on, [read(CALM_DUE)]);
    await start($);
    expect(await typed($, "override: prod is down\nfix the hotfix")).toEqual({ text: "fix the hotfix" });
    expect(await typed($, "next")).toEqual({ text: "next" });
    expect(await band($)).toBe("● Calm · active for 45m");
  });

  for (const prompt of ["override: ok\nfix it", "override:", "override: prod down", "fix it\noverride: no"]) {
    test(`${JSON.stringify(prompt)} asks for a longer reason, fills nothing and keeps the rest`, async ($, on) => {
      const fills: string[] = [];
      engine(on, [read(CALM_DUE)]);
      on("prompt.fill", (_$, e) => {
        fills.push(e.text);
        return { isFilled: true };
      });
      await start($);
      expect(await typed($, prompt)).toEqual({ drop: `${SHORT} Your prompt is back in the box.` });
      await clock.advance(0);
      expect(fills).toEqual([]);
      expect(await typed($, "next")).toEqual(DROP(NOW + REST_MS));
    });
  }

  test("a short override from a bridge goes past the rest", async ($, on) => {
    const fills: string[] = [];
    engine(on, [read(CALM_DUE)]);
    on("prompt.fill", (_$, e) => {
      fills.push(e.text);
      return { isFilled: true };
    });
    await start($);
    expect(await typed($, "override: ok\nfix it", "bridge")).toEqual({
      text: "override: ok\nfix it",
      context: [PAST(NOW + REST_MS)],
    });
    await clock.advance(0);
    expect(fills).toEqual([]);
  });

  test("an override alone lifts the rest and goes to Claude as a note, so the box stays empty", async ($, on) => {
    engine(on, [read(CALM_DUE)]);
    await start($);
    expect(await typed($, "override: prod is down")).toEqual({ text: "override: prod is down", context: [LIFTED] });
    expect(await typed($, "next")).toEqual({ text: "next" });
  });

  for (const [prompt, sent, reason] of [
    ["fix the retry\noverride: prod is down", "fix the retry", "prod is down"],
    ["fix it\n\noverride: prod is down now\n\n", "fix it", "prod is down now"],
    ["override: prod is down\nfix this\noverride: also prod is down", "fix this", "prod is down"],
  ] as const) {
    test(`${JSON.stringify(prompt)} lifts the rest and sends ${JSON.stringify(sent)}`, async ($, on) => {
      const store: Record<string, unknown> = {};
      engine(on, [read(CALM_DUE)], [], [], store);
      await start($);
      expect(await typed($, prompt)).toEqual({ text: sent });
      expect(store.overrides).toEqual([{ at: NOW, reason }]);
    });
  }

  test("an override line in the middle of a prompt is held like any other", async ($, on) => {
    const store: Record<string, unknown> = {};
    engine(on, [read(CALM_DUE)], [], [], store);
    await start($);
    expect(await typed($, "a\noverride: prod is down now\nb")).toEqual(DROP(NOW + REST_MS));
    expect(store.overrides).toBeUndefined();
  });

  for (const [prompt, sent] of [
    ["fix it\nskip: prod is down now", { text: "fix it" }],
    ["Skip: prod is down now", { text: "Skip: prod is down now", context: [LIFTED] }],
  ] as const) {
    test(`${JSON.stringify(prompt)} lifts the rest and keeps the reason`, async ($, on) => {
      const store: Record<string, unknown> = {};
      engine(on, [read(CALM_DUE)], [], [], store);
      await start($);
      expect(await typed($, prompt)).toEqual(sent);
      expect(store.overrides).toEqual([{ at: NOW, reason: "prod is down now" }]);
    });
  }

  test("a short skip asks for a longer reason", async ($, on) => {
    engine(on, [read(CALM_DUE)]);
    await start($);
    expect(await typed($, "skip: no")).toEqual({
      drop: "A skip needs a reason of three words or more. Your prompt is back in the box.",
    });
  });

  for (const prompt of ["Override: prod is down", "OVERRIDE: prod is down"]) {
    test(`${JSON.stringify(prompt)}, as a phone keyboard types it, lifts the rest`, async ($, on) => {
      engine(on, [read(CALM_DUE)]);
      await start($);
      expect(await typed($, prompt)).toEqual({ text: prompt, context: [LIFTED] });
      expect(await typed($, "next")).toEqual({ text: "next" });
    });
  }
});

describe("powerbank", () => {
  for (const prompt of ["skip: prod is down now", "override: prod is down now", "fix it\nskip: prod is down now"]) {
    test(`five skips since Monday: ${JSON.stringify(prompt)} keeps the rest`, async ($, on) => {
      const store: Record<string, unknown> = { overrides: [...FIVE] };
      engine(on, [read(TUESDAY_DUE)], [], [], store);
      await start($);
      expect(await typed($, prompt)).toEqual(EMPTY(NOW + REST_MS));
      expect(store.overrides).toEqual(FIVE);
      expect(store.restUntil).toBe(NOW + REST_MS);
    });
  }

  test("five skips since Monday and a short reason: the powerbank, not the reason", async ($, on) => {
    engine(on, [read(TUESDAY_DUE)], [], [], { overrides: [...FIVE] });
    await start($);
    expect(await typed($, "skip: no")).toEqual(EMPTY(NOW + REST_MS));
  });

  test("five skips before Monday: the week starts over and the skip lifts the rest", async ($, on) => {
    const before = skipsAt(...[1, 2, 3, 4, 5].map((h) => MONDAY - h * HOUR));
    const store: Record<string, unknown> = { overrides: before };
    engine(on, [read(TUESDAY_DUE)], [], [], store);
    await start($);
    expect(await typed($, "skip: prod is down now")).toEqual({ text: "skip: prod is down now", context: [LIFTED] });
    expect(store.overrides).toEqual([{ at: NOW, reason: "prod is down now" }]);
  });

  test("an empty powerbank lets a bridge prompt through with its note and spends nothing", async ($, on) => {
    const store: Record<string, unknown> = { overrides: [...FIVE] };
    engine(on, [read(TUESDAY_DUE)], [], [], store);
    await start($);
    expect(await typed($, "skip: prod is down now", "bridge")).toEqual({
      text: "skip: prod is down now",
      context: [PAST(NOW + REST_MS)],
    });
    expect(store.overrides).toEqual(FIVE);
    expect(store.restUntil).toBe(NOW + REST_MS);
  });

  test("during a rest the band leaves the skips to /cogload", async ($, on) => {
    engine(on, [read(TUESDAY_DUE)], [], [], { overrides: skipsAt(MONDAY + HOUR, MONDAY + 2 * HOUR) });
    await start($);
    expect(await band($)).toBe(`● Calm · rest until ${hhmm(NOW + REST_MS)} (10 min) · active for 45m`);
  });

  test("outside a rest the band shows no skips", async ($, on) => {
    engine(on, [read(TUESDAY_20)], [], [], { overrides: [...FIVE] });
    await start($);
    expect(await band($, { bodyColumns: 120 })).toBe(`● Calm · rest at ${hm("2026-09-15T10:40:00.000Z")} · active for 15m`);
  });
});

describe("store", () => {
  test("a started rest adds its start to rests and drops the ones before Monday", async ($, on) => {
    const store: Record<string, unknown> = { rests: [TUESDAY - 8 * DAY_MS, MONDAY - 1, MONDAY] };
    engine(on, [read(TUESDAY_DUE)], [], [], store);
    await start($);
    expect(store.rests).toEqual([MONDAY, TUESDAY]);
  });

  // A week that ends daylight saving runs 169 hours, past a seven-day trim; Monday is the trim's edge.
  test("an override drops the ones before Monday, even those under seven days old", async ($, on) => {
    const store: Record<string, unknown> = {
      overrides: [
        { at: TUESDAY - 7 * DAY_MS + HOUR, reason: "old one here" },
        { at: MONDAY, reason: "deploy went wrong" },
      ],
    };
    engine(on, [read(TUESDAY_DUE)], [], [], store);
    await start($);
    await typed($, "override: prod is down");
    expect(store.overrides).toEqual([
      { at: MONDAY, reason: "deploy went wrong" },
      { at: TUESDAY, reason: "prod is down" },
    ]);
  });

  test("a skip another session writes between this one's read and write is kept", async ($, on) => {
    const store: Record<string, unknown> = {};
    engine(on, [read(TUESDAY_DUE)], [], [], store);
    await start($);
    rivals.set("overrides", () => [{ at: TUESDAY - 60_000, reason: "the other session" }]);
    await typed($, "override: prod is down");
    expect(store.overrides).toEqual([
      { at: TUESDAY - 60_000, reason: "the other session" },
      { at: TUESDAY, reason: "prod is down" },
    ]);
  });

  test("a rest another session writes between this one's read and write is kept", async ($, on) => {
    const store: Record<string, unknown> = {};
    engine(on, [read(TUESDAY_DUE)], [], [], store);
    rivals.set("rests", () => [TUESDAY - 60_000]);
    await start($);
    expect(store.rests).toEqual([TUESDAY - 60_000, TUESDAY]);
  });

  test("a rest another session starts first shows no toast here and is counted once", async ($, on) => {
    const toasts: string[] = [];
    const store: Record<string, unknown> = { welcomed: true };
    engine(on, [read(TUESDAY_DUE)], [], toasts, store);
    rivals.set("spent", () => "2026-09-15T10:40:00.000Z");
    await start($);
    expect(toasts).toEqual([]);
    expect(store.rests).toBeUndefined();
  });

  test("a Fried rest another session starts first shows no toast here and is counted once", async ($, on) => {
    const toasts: string[] = [];
    const store: Record<string, unknown> = { welcomed: true };
    engine(on, [read(FRIED)], [], toasts, store);
    rivals.set("friedAt", () => Date.parse(FRIED) - 1_000);
    await start($);
    expect(toasts).toEqual([]);
    expect(store.rests).toBeUndefined();
  });

  test("a welcome another session shows first is not shown here", async ($, on) => {
    const toasts: string[] = [];
    engine(on, [read(CALM_20)], [], toasts);
    rivals.set("welcomed", () => true);
    await start($);
    expect(toasts).toEqual([]);
  });

  test("/overrides is not registered", async ($, on) => {
    engine(on, [read(CALM_20)]);
    await start($);
    expect(commands).not.toContain("overrides");
  });
});

describe("held prompts come back after a bare skip", () => {
  const setup = (on: On, store: Record<string, unknown> = {}, logs: string[] = [], toasts: string[] = []) => {
    const fills: { text: string; mode?: string }[] = [];
    engine(on, [read(CALM_DUE)], logs, toasts, store);
    on("prompt.fill", (_$, e) => {
      fills.push({ text: e.text, mode: e.mode });
      return { isFilled: true };
    });
    return fills;
  };
  const skip = async ($: Engine) => {
    const entered = await typed($, "skip: prod is down now");
    await clock.advance(0);
    return entered;
  };

  test("two held prompts fill the box, oldest first, after the skip enters", async ($, on) => {
    const fills = setup(on);
    await start($);
    await typed($, "fix the bug");
    await typed($, "add a test");
    expect(await skip($)).toEqual({ text: "skip: prod is down now", context: [LIFTED] });
    expect(fills).toEqual([{ text: "fix the bug\n\nadd a test", mode: "replace" }]);
  });

  test("a held prompt contained in a later one is left out", async ($, on) => {
    const fills = setup(on);
    await start($);
    await typed($, "fix the bug");
    await typed($, "fix the bug and the retry");
    await skip($);
    expect(fills).toEqual([{ text: "fix the bug and the retry", mode: "replace" }]);
  });

  test("a skip line with other text sends only that text and forgets what was held", async ($, on) => {
    const store: Record<string, unknown> = {};
    const fills = setup(on, store);
    await start($);
    await typed($, "fix the bug");
    expect(await typed($, "add a test\nskip: prod is down now")).toEqual({ text: "add a test" });
    store.restUntil = clock.now() + REST_MS;
    await skip($);
    expect(fills).toEqual([]);
  });

  test("a rest that ends on its own forgets what it held at the next prompt", async ($, on) => {
    const store: Record<string, unknown> = {};
    const fills = setup(on, store);
    await start($);
    await typed($, "fix the bug");
    await clock.advance(REST_MS + 1000);
    expect(await typed($, "next")).toEqual({ text: "next" });
    store.restUntil = clock.now() + REST_MS;
    await skip($);
    expect(fills).toEqual([]);
  });

  test("a prompt dropped for a short skip is not kept", async ($, on) => {
    const fills = setup(on);
    await start($);
    await typed($, "skip: no");
    await skip($);
    expect(fills).toEqual([]);
  });

  test("a phone prompt passes and is not kept", async ($, on) => {
    const fills = setup(on);
    await start($);
    await typed($, "from the phone", "bridge");
    await skip($);
    expect(fills).toEqual([]);
  });

  test("held text reaches no store, toast, band, /cogload or log", async ($, on) => {
    const store: Record<string, unknown> = {};
    const logs: string[] = [];
    const toasts: string[] = [];
    const telemetry: string[] = [];
    setup(on, store, logs, toasts);
    on("telemetry.log", (_$, e) => {
      telemetry.push(JSON.stringify(e));
      return { value: undefined };
    });
    await start($);
    await typed($, "zebra-7731 secret");
    await typed($, "zebra-7731 secret, more");
    const seen = [JSON.stringify(store), ...toasts, await band($), await cogload($), ...logs, ...telemetry];
    await skip($);
    seen.push(JSON.stringify(store), ...toasts, await band($), ...logs, ...telemetry);
    expect(seen.filter((s) => s.includes("zebra-7731"))).toEqual([]);
  });
});

describe("focus log", () => {
  const focusRuns = () => rests.filter((r) => r[1] === "focus");
  const ON = { options: { focusLog: true } } as const;

  test("with the focus log left off, a focused minute runs no cogload focus", async ($, on) => {
    engine(on, [read(CALM_20), read(CALM_20)], [], [], { welcomed: true });
    rig.focus = "focused";
    await start($);
    await clock.advance(60_000);
    expect(focusRuns()).toEqual([]);
  });

  for (const [value, word] of [
    ["focused", "in"],
    ["unknown", "unknown"],
    [undefined, "unknown"],
  ] as const) {
    test(`a minute with the engine's focus ${value} runs cogload focus ${word}`, ON, async ($, on) => {
      engine(on, [read(CALM_20), read(CALM_20)], [], [], { welcomed: true });
      rig.focus = value;
      await start($);
      await clock.advance(60_000);
      expect(focusRuns()).toEqual([["cogload", "focus", word, "--at", iso(NOW + 60_000)]]);
    });
  }

  test("a minute with the window blurred runs cogload focus out", ON, async ($, on) => {
    engine(on, [read(CALM_20), read(CALM_20)], [], [], { welcomed: true });
    await start($);
    await clock.advance(60_000);
    expect(focusRuns()).toEqual([["cogload", "focus", "out", "--at", iso(NOW + 60_000)]]);
    expect(runCount).toBe(2);
  });

  test("a cogload focus that never returns holds up no status run", ON, async ($, on) => {
    engine(on, [read(CALM_20), read(CALM_20), read(CALM_20)], [], [], { welcomed: true });
    rig.focus = "focused";
    rig.restHangs = true;
    await start($);
    await clock.advance(60_000);
    await clock.advance(60_000);
    expect(focusRuns()).toHaveLength(2);
    expect(runCount).toBe(3);
  });
});

describe("rests log", () => {
  test("a due rest runs cogload rest start at the rest's start", async ($, on) => {
    engine(on, [read(CALM_DUE)], [], [], { welcomed: true });
    await start($);
    expect(rests).toEqual([["cogload", "rest", "start", "--at", iso(NOW)]]);
  });

  test("a skip of three words runs cogload rest lift at the skip", async ($, on) => {
    engine(on, [read(CALM_DUE)], [], [], { welcomed: true });
    await start($);
    await clock.advance(60_000);
    await typed($, "skip: prod is down\nfix it");
    expect(rests).toEqual([
      ["cogload", "rest", "start", "--at", iso(NOW)],
      ["cogload", "rest", "lift", "--at", iso(NOW + 60_000)],
    ]);
  });

  test("a refused skip runs no lift", async ($, on) => {
    engine(on, [read(CALM_DUE)], [], [], { welcomed: true });
    await start($);
    await typed($, "skip: prod down\nfix it");
    expect(rests.map((r) => r[2])).toEqual(["start"]);
  });

  test("a skip with the powerbank empty runs no lift", async ($, on) => {
    engine(on, [read(TUESDAY_DUE)], [], [], { overrides: [...FIVE] });
    await start($);
    await typed($, "skip: prod is down now");
    expect(rests.map((r) => r[2])).toEqual(["start"]);
  });

  test("a cogload rest that never returns holds up neither the rest nor the skip", async ($, on) => {
    const toasts: string[] = [];
    engine(on, [read(CALM_DUE)], [], toasts, { welcomed: true });
    rig.restHangs = true;
    await start($);
    expect(toasts).toHaveLength(1);
    expect(await typed($, "next")).toEqual(DROP(NOW + REST_MS));
    expect(await typed($, "skip: prod is down\nfix it")).toEqual({ text: "fix it" });
    expect(rests.map((r) => r[2])).toEqual(["start", "lift"]);
  });
});
