import type { On } from "claude-code";
import { describe, expect, test } from "claude-code/testing";
import type { Engine } from "claude-code/testing";
import {
  DAY_MS,
  iso,
  read,
  edited,
  CALM_DUE,
  AFTER,
  NOW,
  clock,
  notes,
  rivals,
  stuck,
  engine,
  start,
  band,
  REST_MS,
  hhmm,
  cogload,
  typed,
  rig,
} from "./engine";
import type { Answer } from "./engine";

describe("active hours", () => {
  const HOURS = { options: { activeFrom: "09:00", activeUntil: "18:00" } } as const;
  const ENDED = (end: string) => `Active hours ended at ${end}. Time to stop for today. Change them in /config.`;
  const offToasts = (toasts: string[]) => toasts.filter((text) => text.startsWith("Active hours"));
  // The next local h:m at or after the clock.
  const local = (h: number, m = 0) => {
    const d = new Date(clock.now());
    d.setHours(h, m, 0, 0);
    return d.getTime() < clock.now() ? d.getTime() + DAY_MS : d.getTime();
  };
  // These tests move the clock by local hours, so the minutes they read depend on the zone: AFTER's line stands in for each, printed at the clock's time.
  const quiet = (): Partial<Answer> => edited(AFTER, { asOf: iso(clock.now()) });
  const setup = async ($: Engine, on: On, h: number, m = 0, store: Record<string, unknown> = {}) => {
    const toasts: string[] = [];
    store.welcomed = true;
    engine(on, [quiet], [], toasts, store);
    await clock.set(local(h, m));
    await start($);
    return { toasts, store };
  };

  test("off by default: no toast and no band part at 20:00", async ($, on) => {
    const { toasts } = await setup($, on, 20);
    expect(await typed($, "plan")).toEqual({ text: "plan" });
    await clock.advance(0);
    expect(offToasts(toasts)).toEqual([]);
    expect(await band($)).toBe("● Calm · active for 6h00");
  });

  test("the wrap-up at 20:00 raises one system notification, and 20:10 none", HOURS, async ($, on) => {
    await setup($, on, 20);
    await typed($, "plan");
    await clock.advance(10 * 60_000);
    await typed($, "plan");
    await clock.advance(0);
    expect(notes.filter((text) => text.startsWith("Active hours"))).toEqual([ENDED("18:00")]);
  });

  test("set to 09:00-18:00, a prompt at 20:00 goes and raises the toast", HOURS, async ($, on) => {
    const { toasts } = await setup($, on, 20);
    expect(await typed($, "plan")).toEqual({ text: "plan" });
    await clock.advance(0);
    expect(offToasts(toasts)).toEqual([ENDED("18:00")]);
  });

  test("12:00 is active", HOURS, async ($, on) => {
    const { toasts } = await setup($, on, 12);
    await typed($, "plan");
    await clock.advance(0);
    expect(offToasts(toasts)).toEqual([]);
    expect(await band($)).toBe("● Calm · active for 6h00");
  });

  test("17:59 is active; 18:00 warns once, and 18:10 does not", HOURS, async ($, on) => {
    const { toasts, store } = await setup($, on, 17, 59);
    await typed($, "plan");
    await clock.advance(0);
    expect(offToasts(toasts)).toEqual([]);
    await clock.set(local(18));
    expect(await typed($, "plan")).toEqual({ text: "plan" });
    await clock.advance(0);
    expect(offToasts(toasts)).toEqual([ENDED("18:00")]);
    expect(store.offWarnedAt).toBe(clock.now());
    expect(await band($)).toBe("● Calm · off hours since 18:00 · active for 6h00");
    await clock.set(local(18, 10));
    await typed($, "plan");
    await clock.advance(0);
    expect(offToasts(toasts)).toEqual([ENDED("18:00")]);
  });

  test("a toast at 18:00 still covers 07:00 the next morning", HOURS, async ($, on) => {
    const { toasts, store } = await setup($, on, 6, 59);
    store.offWarnedAt = local(18) - DAY_MS;
    await clock.set(local(7));
    await typed($, "plan");
    await clock.advance(0);
    expect(offToasts(toasts)).toEqual([]);
  });

  test("a toast yesterday does not cover today's off hours", HOURS, async ($, on) => {
    const { toasts, store } = await setup($, on, 17, 59);
    store.offWarnedAt = local(18, 5) - DAY_MS;
    await clock.set(local(18));
    await typed($, "plan");
    await clock.advance(0);
    expect(offToasts(toasts)).toEqual([ENDED("18:00")]);
  });

  test("another session's toast in this off period covers this one", HOURS, async ($, on) => {
    const { toasts, store } = await setup($, on, 18, 10);
    store.offWarnedAt = clock.now() - 5 * 60_000;
    await typed($, "plan");
    await clock.advance(0);
    expect(offToasts(toasts)).toEqual([]);
  });

  test("an off-hours toast another session shows first is not shown here", HOURS, async ($, on) => {
    const { toasts } = await setup($, on, 20);
    rivals.set("offWarnedAt", () => clock.now());
    await typed($, "plan");
    await clock.advance(0);
    expect(offToasts(toasts)).toEqual([]);
  });

  const NIGHT = { options: { activeFrom: "22:00", activeUntil: "06:00" } } as const;

  test("22:00-06:00: 23:00 is active", NIGHT, async ($, on) => {
    const { toasts } = await setup($, on, 23);
    await typed($, "plan");
    await clock.advance(0);
    expect(offToasts(toasts)).toEqual([]);
  });

  test("22:00-06:00: 05:59 past midnight is active, 06:00 warns", NIGHT, async ($, on) => {
    const { toasts } = await setup($, on, 5, 59);
    await typed($, "plan");
    await clock.advance(0);
    expect(offToasts(toasts)).toEqual([]);
    expect(await band($)).toBe("● Calm · active for 6h00");
    await clock.set(local(6));
    await typed($, "plan");
    await clock.advance(0);
    expect(offToasts(toasts)).toEqual([ENDED("06:00")]);
    expect(await band($)).toBe("● Calm · off hours since 06:00 · active for 6h00");
  });

  test("22:00-06:00: a toast at 06:00 still covers 21:59", NIGHT, async ($, on) => {
    const { toasts, store } = await setup($, on, 21, 58);
    store.offWarnedAt = local(6) - DAY_MS;
    await clock.set(local(21, 59));
    await typed($, "plan");
    await clock.advance(0);
    expect(offToasts(toasts)).toEqual([]);
  });

  test("a phone prompt and /cogload raise nothing; the next typed prompt does", HOURS, async ($, on) => {
    const { toasts } = await setup($, on, 20);
    rig.todayRuns = [{ stdout: "{}" }];
    await typed($, "plan", "bridge");
    await cogload($).catch(() => "");
    await clock.advance(0);
    expect(offToasts(toasts)).toEqual([]);
    await typed($, "plan");
    await clock.advance(0);
    expect(offToasts(toasts)).toEqual([ENDED("18:00")]);
  });

  for (const [end, shows] of [
    ["20:30", true],
    ["19:00", false],
  ] as const) {
    test(
      `after a toast at 20:00, hours ending at ${end} ${shows ? "warn" : "do not warn"} again at 20:40`,
      { options: { activeFrom: "09:00", activeUntil: end } },
      async ($, on) => {
        const { toasts, store } = await setup($, on, 20, 40);
        store.offWarnedAt = clock.now() - 40 * 60_000;
        await typed($, "plan");
        await clock.advance(0);
        expect(offToasts(toasts)).toEqual(shows ? [ENDED(end)] : []);
      },
    );
  }

  for (const [hours, missing] of [
    [{ activeFrom: "09:00", activeUntil: "off" }, "an end"],
    [{ activeFrom: "off", activeUntil: "18:00" }, "a start"],
  ] as const) {
    test(`${hours.activeFrom}-${hours.activeUntil} says ${missing} is missing, once per load`, { options: hours }, async ($, on) => {
      const { toasts } = await setup($, on, 20);
      expect(await band($, { bodyColumns: 40 })).toBe("● Calm · active for 6h00");
      expect(await band($)).toBe("● Calm · active for 6h00");
      expect(await typed($, "plan")).toEqual({ text: "plan" });
      await clock.advance(3000);
      // AFTER's line counts 15 decisions.
      expect(toasts).toEqual([`Active hours need ${missing} too. Pick it in /config.`, "15 decisions this hour. Batch the questions, or let one agent wait."]);
    });
  }

  for (const [hours, wanted] of [
    [{ activeFrom: "9:00", activeUntil: "18:00" }, "a start like 09:00"],
    [{ activeFrom: "09:00", activeUntil: "24:00" }, "an end like 18:00"],
    [{ activeFrom: "6pm", activeUntil: "off" }, "a start like 09:00"],
  ] as const) {
    test(`${hours.activeFrom}-${hours.activeUntil} asks for ${wanted}`, { options: hours }, async ($, on) => {
      const { toasts } = await setup($, on, 20);
      expect(await band($)).toBe("● Calm · active for 6h00");
      await clock.advance(3000);
      expect(toasts.filter((text) => text.startsWith("Active hours"))).toEqual([`Active hours need ${wanted}. Fix it in /config.`]);
    });
  }

  for (const [key, value, toast] of [
    ["cognitive-load.activeUntil", "off", "Active hours need an end too. Pick it in /config."],
    ["cognitive-load.activeFrom", "off", "Active hours need a start too. Pick it in /config."],
    ["cognitive-load.activeUntil", "18:60", "Active hours need an end like 18:00. Fix it in /config."],
    ["cognitive-load.activeUntil", "19:00", null],
    ["cognitive-load.activeUntil", "19:15", null],
  ] as const) {
    test(`/config ${key}=${value} after 09:00-18:00 ${toast === null ? "says nothing" : "says what is missing"}`, HOURS, async ($, on) => {
      const { toasts } = await setup($, on, 12);
      await $.config.set({
        key,
        value,
        previous: key.endsWith("From") ? "09:00" : "18:00",
        provider: { plugin: "cognitive-load", tier: "user" },
        origin: { kind: "composer" },
      });
      await clock.advance(3000);
      expect(toasts.filter((text) => text.startsWith("Active hours"))).toEqual(toast === null ? [] : [toast]);
    });
  }

  const weekOf = (at: number) => {
    const d = new Date(at);
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return d.getTime();
  };

  test("a typed prompt at 20:00 and 07:30 counts, one at 10:00 does not", HOURS, async ($, on) => {
    const { store } = await setup($, on, 20);
    await typed($, "plan");
    const week = weekOf(clock.now());
    await clock.set(clock.now() + 11.5 * 60 * 60_000);
    await typed($, "plan");
    await clock.set(clock.now() + 2.5 * 60 * 60_000);
    await typed($, "plan");
    // 07:30 is the next morning, a new week when today is Sunday.
    expect(store.offHoursPrompts).toEqual({ week: weekOf(clock.now()), typed: weekOf(clock.now()) === week ? 2 : 1, remote: 0 });
  });

  test("with 22:00-06:00, a prompt at 15:00 counts and one at 23:00 does not", { options: { activeFrom: "22:00", activeUntil: "06:00" } }, async ($, on) => {
    const { store } = await setup($, on, 15);
    const week = weekOf(clock.now());
    await typed($, "plan");
    await clock.set(clock.now() + 8 * 60 * 60_000);
    await typed($, "plan");
    expect(store.offHoursPrompts).toEqual({ week, typed: 1, remote: 0 });
  });

  test("with an 18:00 end, a typed prompt at 17:59 does not count and a phone prompt at 18:01 does", HOURS, async ($, on) => {
    await setup($, on, 17, 59);
    await typed($, "plan");
    await clock.set(clock.now() + 2 * 60_000);
    await typed($, "plan", "bridge");
    rig.todayRuns = [{ stdout: "{}" }];
    expect(await cogload($)).toBe("Nothing scored this hour.\nAfter hours this week: 1 prompt, 1 of them through Remote Control.");
  });

  test("a phone prompt at 20:00 counts as remote", HOURS, async ($, on) => {
    const { store } = await setup($, on, 20);
    await typed($, "plan", "bridge");
    expect(store.offHoursPrompts).toEqual({ week: weekOf(clock.now()), typed: 0, remote: 1 });
  });

  test("a prompt held by a rest and the skip that lifts it count 2", HOURS, async ($, on) => {
    const { store } = await setup($, on, 20);
    store.restUntil = clock.now() + 10 * 60_000;
    const week = weekOf(clock.now());
    expect(await typed($, "plan")).toHaveProperty("drop");
    await clock.set(clock.now() + 60_000);
    await typed($, "skip: prod is down, fixing it");
    expect(store.offHoursPrompts).toEqual({ week, typed: 2, remote: 0 });
  });

  test("a prompt in a new week starts the count over", HOURS, async ($, on) => {
    const { store } = await setup($, on, 20);
    const week = weekOf(clock.now());
    store.offHoursPrompts = { week: week - 7 * DAY_MS, typed: 4, remote: 1 };
    await typed($, "plan");
    expect(store.offHoursPrompts).toEqual({ week, typed: 1, remote: 0 });
  });

  test("another session's count landing first is kept", HOURS, async ($, on) => {
    const { store } = await setup($, on, 20);
    const week = weekOf(clock.now());
    rivals.set("offHoursPrompts", () => ({ week, typed: 0, remote: 1 }));
    await typed($, "plan");
    expect(store.offHoursPrompts).toEqual({ week, typed: 1, remote: 1 });
  });

  test("a late count from last week keeps the next week's count another session wrote first", HOURS, async ($, on) => {
    const { store } = await setup($, on, 20);
    const next = { week: weekOf(clock.now()) + 7 * DAY_MS, typed: 3, remote: 0 };
    rivals.set("offHoursPrompts", () => next);
    await typed($, "plan");
    expect(store.offHoursPrompts).toEqual(next);
  });

  test("a count whose write never finishes still lets the prompt go", HOURS, async ($, on) => {
    await setup($, on, 20);
    stuck.add("offHoursPrompts");
    expect(await typed($, "plan", "bridge")).toEqual({ text: "plan" });
  });

  test("without active hours, a prompt at 20:00 counts nothing", async ($, on) => {
    const { store } = await setup($, on, 20);
    await typed($, "plan");
    expect(store.offHoursPrompts).toBeUndefined();
  });

  for (const [typedN, remote, line] of [
    [58, 3, "After hours this week: 61 prompts, 3 of them through Remote Control."],
    [1, 0, "After hours this week: 1 prompt."],
  ] as const) {
    test(`/cogload with ${typedN} typed and ${remote} remote, and no rest this week`, HOURS, async ($, on) => {
      const { store } = await setup($, on, 20);
      store.offHoursPrompts = { week: weekOf(clock.now()), typed: typedN, remote };
      rig.todayRuns = [{ stdout: "{}" }];
      expect(await cogload($)).toBe(`Nothing scored this hour.\n${line}`);
    });
  }

  for (const [name, options, weeksAgo] of [
    ["once active hours are off", {}, 0],
    ["without an entry for this week", HOURS, 1],
  ] as const) {
    test(`/cogload has no after-hours line ${name}`, options, async ($, on) => {
      const { store } = await setup($, on, 20);
      store.offHoursPrompts = { week: weekOf(clock.now()) - weeksAgo * 7 * DAY_MS, typed: 5, remote: 0 };
      rig.todayRuns = [{ stdout: "{}" }];
      expect(await cogload($)).toBe("Nothing scored this hour.");
    });
  }

  test("one bound set keeps a running rest's part in the band", { options: { activeFrom: "09:00", activeUntil: "off" } }, async ($, on) => {
    engine(on, [read(CALM_DUE)], [], [], { welcomed: true });
    await start($);
    expect(await band($)).toBe(`● Calm · rest until ${hhmm(NOW + REST_MS)} (10 min) · active for 45m`);
  });

  for (const [hours, expected] of [
    [{ activeFrom: "18:00", activeUntil: "18:00" }, []],
    [{ activeFrom: "18:00", activeUntil: "19:00" }, ["19:00"]],
  ] as const) {
    test(`at 20:00 with ${hours.activeFrom}-${hours.activeUntil}`, { options: hours }, async ($, on) => {
      const { toasts } = await setup($, on, 20);
      await typed($, "plan");
      await clock.advance(0);
      expect(offToasts(toasts)).toEqual(expected.map(ENDED));
      expect(await band($)).toBe(expected.length === 0 ? "● Calm · active for 6h00" : `● Calm · off hours since ${expected[0]} · active for 6h00`);
    });
  }

  const OFF = { activeFrom: "09:00", activeUntil: "18:00", activeOnWeekends: false };
  const WEEKEND = "It is the weekend. Time to stop for today. Change it in /config.";
  // 18 to 21 September 2026 are Friday to Monday.
  const at = (day: number, h: number) => new Date(2026, 8, day, h).getTime();
  // The clock starts there: a jump over days runs every minute's tick.
  const setupAt = async ($: Engine, on: On, day: number, h: number, store: Record<string, unknown> = {}) => {
    const toasts: string[] = [];
    store.welcomed = true;
    engine(on, [Object.assign(quiet, { from: iso(at(day, h)) })], [], toasts, store);
    await start($);
    return { store, stops: () => toasts.filter((text) => text.includes("Time to stop for today")) };
  };
  const plan = async ($: Engine) => {
    expect(await typed($, "plan")).toEqual({ text: "plan" });
    await clock.advance(0);
  };

  test("with weekends off, Saturday 11:00 raises the weekend toast, reads weekend and counts", { options: OFF }, async ($, on) => {
    const { stops, store } = await setupAt($, on, 19, 11);
    await plan($);
    expect(stops()).toEqual([WEEKEND]);
    expect(notes).toEqual([WEEKEND]);
    expect(await band($)).toBe("● Calm · weekend · active for 6h00");
    expect(store.offHoursPrompts).toEqual({ week: at(14, 0), typed: 1, remote: 0 });
  });

  test("with activeOnWeekends left out, Saturday 11:00 is active", HOURS, async ($, on) => {
    const { stops, store } = await setupAt($, on, 19, 11);
    await plan($);
    expect(stops()).toEqual([]);
    expect(await band($)).toBe("● Calm · active for 6h00");
    expect(store.offHoursPrompts).toBeUndefined();
  });

  for (const [last, warnedAt, now, day, h, expected] of [
    ["Friday 20:00", at(18, 20), "Saturday 11:00", 19, 11, [WEEKEND]],
    ["Saturday 08:00", at(19, 8), "Saturday 11:00", 19, 11, []],
    ["Saturday 11:00", at(19, 11), "Saturday 19:00", 19, 19, []],
    ["Saturday 19:00", at(19, 19), "Sunday 11:00", 20, 11, [WEEKEND]],
  ] as const) {
    test(`with weekends off, after a toast on ${last}, ${now} ${expected.length === 0 ? "stays quiet" : "warns"}`, { options: OFF }, async ($, on) => {
      const { stops } = await setupAt($, on, day, h, { offWarnedAt: warnedAt });
      await plan($);
      expect(stops()).toEqual([...expected]);
    });
  }

  for (const [name, day, h, part] of [
    ["Friday 20:00", 18, 20, " · off hours since 18:00"],
    ["Monday 07:00", 21, 7, " · off hours since 18:00"],
    ["Monday 11:00", 21, 11, ""],
  ] as const) {
    test(`with weekends off, ${name} reads as before`, { options: OFF }, async ($, on) => {
      await setupAt($, on, day, h);
      expect(await band($)).toBe(`● Calm${part} · active for 6h00`);
    });
  }

  test("a rest running on Saturday keeps its part in the band", { options: OFF }, async ($, on) => {
    await setupAt($, on, 19, 11, { restUntil: at(19, 11) + 10 * 60_000 });
    expect(await band($)).toBe("● Calm · rest until 11:10 (10 min) · active for 6h00");
  });

  test("activeOnWeekends false without active hours does nothing", { options: { activeOnWeekends: false } }, async ($, on) => {
    const { stops } = await setupAt($, on, 19, 11);
    await plan($);
    expect(stops()).toEqual([]);
    expect(await band($)).toBe("● Calm · active for 6h00");
  });
});
