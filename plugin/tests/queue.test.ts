import type { On } from "claude-code";
import { describe, expect, test } from "claude-code/testing";
import type { Engine } from "claude-code/testing";
import {
  recorded,
  read,
  edited,
  live,
  CALM_DUE,
  HEATING_20,
  NOW,
  clock,
  runCount,
  sent,
  rivals,
  engine,
  start,
  turnOnly,
  turnStart,
  turn,
  band,
  REST_MS,
  hhmm,
  hm,
  REST_1541,
  BACK,
  LIFTED,
  cogload,
  typed,
  MONDAY,
  today,
  rig,
} from "./engine";
import type { Run } from "./engine";

describe("queued prompts", () => {
  const REFUSED = "Your queued prompt did not go: a hook dropped it. It stays in the box, and goes at the next minute.";
  // The box as Claude Code keeps it: a dropped prompt goes back in, an entered one leaves it empty, a fill replaces it.
  const setup = (on: On, runs: Run[] = [read(CALM_DUE)], store: Record<string, unknown> = {}) => {
    const box = { text: "" };
    const fills: string[] = [];
    const toasts: string[] = [];
    const ran: string[] = [];
    engine(on, runs, [], toasts, store);
    on("command.run", (_$, e) => {
      if (e.origin.kind === "plugin") ran.push(`${e.command}|${e.args}`);
      return { text: "" };
    });
    on("prompt.read", () => ({ value: { text: box.text, cursor: box.text.length } }));
    on("prompt.fill", (_$, e) => {
      fills.push(e.text);
      box.text = e.text;
      return { isFilled: true };
    });
    const enter = async ($: Engine, text: string) => {
      const r = await typed($, text);
      box.text = r.drop === undefined ? "" : text;
      return r;
    };
    return { box, fills, toasts, ran, enter };
  };

  test("a composer prompt during a rest is queued for its end and left in the box", async ($, on) => {
    const { fills, enter } = setup(on);
    await start($);
    expect(await enter($, "next task")).toEqual({
      drop: `Queued for ${hhmm(NOW + REST_MS)}. Stand up and stretch. 10 min left. It stays in the box, and goes as it reads then.`,
    });
    await clock.advance(0);
    expect(fills).toEqual([]);
  });

  test("when the rest ends, the box goes as it reads then, once, and is emptied", async ($, on) => {
    const { box, fills, enter } = setup(on);
    await start($);
    await enter($, "plan A");
    box.text = "plan B";
    await clock.advance(REST_MS);
    expect(sent).toEqual(["plan B"]);
    expect(fills).toEqual([""]);
    box.text = "draft";
    await clock.advance(60_000);
    expect(sent).toEqual(["plan B"]);
  });

  test("a queued box emptied before the rest ends sends nothing", async ($, on) => {
    const { box, enter } = setup(on);
    await start($);
    await enter($, "plan");
    box.text = " \n ";
    await clock.advance(REST_MS);
    expect(sent).toEqual([]);
    rig.todayRuns = [{ stdout: today(null) }];
    expect(await cogload($)).toBe("Nothing scored this hour.\nThis week: 1 rest taken, 5 skips left.");
  });

  test("a prompt sent after the rest ends goes as typed, and the draft after it stays", async ($, on) => {
    const { box, enter } = setup(on, [read("2026-09-14T09:39:30.000Z"), read(CALM_DUE)]);
    await start($);
    await clock.advance(30_000);
    await turn($);
    await enter($, "plan");
    await clock.advance(REST_MS + 10_000);
    expect(await enter($, "next")).toEqual({ text: "next" });
    box.text = "draft";
    await clock.advance(60_000);
    expect(sent).toEqual([]);
  });

  test("text typed during a rest without Enter is not sent", async ($, on) => {
    const { box } = setup(on);
    await start($);
    box.text = "draft";
    await clock.advance(REST_MS);
    expect(sent).toEqual([]);
  });

  test("a held prompt with an attachment is not queued", async ($, on) => {
    const { box } = setup(on);
    await start($);
    const attachments = [{ type: "image", mediaType: "image/png" }] as const;
    expect(await $.prompt.submit({ text: "see this", wait: false, origin: { kind: "composer" }, attachments })).toEqual({
      drop: `Stand up and stretch. 10 min left. ${BACK}`,
    });
    box.text = "see this";
    await clock.advance(REST_MS);
    expect(sent).toEqual([]);
  });

  test("a prompt with an attachment after a queued one unqueues the box", async ($, on) => {
    const { box, enter } = setup(on);
    await start($);
    await enter($, "first plan");
    const attachments = [{ type: "image", mediaType: "image/png" }] as const;
    await $.prompt.submit({ text: "see this", wait: false, origin: { kind: "composer" }, attachments });
    box.text = "see this";
    await clock.advance(REST_MS);
    expect(sent).toEqual([]);
  });

  test("a skip that lifts the rest fills the box from what was held, and the tick sends nothing", async ($, on) => {
    const { fills, enter } = setup(on);
    await start($);
    await enter($, "fix the bug");
    expect(await enter($, "skip: prod is down now")).toEqual({ text: "skip: prod is down now", context: [LIFTED] });
    await clock.advance(0);
    expect(fills).toEqual(["fix the bug"]);
    await clock.advance(60_000);
    expect(sent).toEqual([]);
  });

  test("a short skip in a queued session leaves nothing to send at the end", async ($, on) => {
    const { enter } = setup(on);
    await start($);
    await enter($, "plan");
    await enter($, "skip: no");
    await clock.advance(REST_MS);
    expect(sent).toEqual([]);
  });

  for (const [what, left] of [
    ["sent at the rest's end", "plan"],
    ["emptied before the rest's end", ""],
  ] as const) {
    test(`a queued prompt ${what} does not come back after a bare skip in the next rest`, async ($, on) => {
      const store: Record<string, unknown> = {};
      const { box, fills, enter } = setup(on, undefined, store);
      await start($);
      await enter($, "plan");
      box.text = left;
      await clock.advance(REST_MS);
      store.restUntil = clock.now() + REST_MS;
      await enter($, "skip: prod is down now");
      await clock.advance(0);
      expect(fills.filter((text) => text !== "")).toEqual([]);
      expect(box.text).toBe("");
    });
  }

  test("a rest that ends during a turn leaves the queued box to the person until the turn ends", async ($, on) => {
    const { box, fills, enter } = setup(on);
    await start($);
    await turnStart($);
    await enter($, "plan A");
    await clock.advance(REST_MS);
    expect(sent).toEqual([]);
    box.text = "plan B";
    await turn($);
    await clock.advance(60_000);
    expect(sent).toEqual(["plan B"]);
    expect(fills).toEqual([""]);
  });

  test("Enter on a queued box while a turn outlives the rest sends it once and keeps the next draft", async ($, on) => {
    const { box, fills, enter } = setup(on);
    await start($);
    await turnStart($);
    await enter($, "plan");
    await clock.advance(REST_MS);
    expect(await enter($, "plan")).toEqual({ text: "plan" });
    box.text = "draft";
    await turn($);
    await clock.advance(60_000);
    expect(sent).toEqual([]);
    expect(fills).toEqual([]);
    expect(box.text).toBe("draft");
  });

  test("a queued box emptied while a turn outlives the rest sends no later draft", async ($, on) => {
    const { box, enter } = setup(on);
    await start($);
    await turnStart($);
    await enter($, "plan");
    box.text = "";
    await clock.advance(REST_MS);
    box.text = "draft";
    await turn($);
    await clock.advance(60_000);
    expect(sent).toEqual([]);
    expect(box.text).toBe("draft");
  });

  test("a subagent's turn does not hold up the queued box", async ($, on) => {
    const { enter } = setup(on);
    await start($);
    await turnStart($, "agent-1");
    await enter($, "plan");
    await clock.advance(REST_MS);
    expect(sent).toEqual(["plan"]);
  });

  test("a subagent that ends during the person's turn does not release the queued box", async ($, on) => {
    const { enter } = setup(on);
    await start($);
    await turnStart($);
    await enter($, "plan");
    await turnOnly($, "agent-1");
    await clock.advance(REST_MS);
    expect(sent).toEqual([]);
  });

  test("a bridge prompt during a rest does not queue the box", async ($, on) => {
    const { box } = setup(on);
    await start($);
    box.text = "draft";
    await typed($, "from the phone", "bridge");
    await clock.advance(REST_MS);
    expect(sent).toEqual([]);
  });

  test("a rest another session lifts sends the queued box at the next minute, with a fresh reading", async ($, on) => {
    const store: Record<string, unknown> = {};
    const { enter } = setup(on, [live(CALM_DUE)], store);
    await start($);
    await enter($, "plan");
    await clock.advance(90_000);
    await turn($);
    delete store.restUntil;
    await clock.advance(30_000);
    expect(sent).toEqual(["plan"]);
  });

  test("a send another session counts between this one's read and write is kept", async ($, on) => {
    const store: Record<string, unknown> = {};
    const { enter } = setup(on, undefined, store);
    await start($);
    await enter($, "plan");
    rivals.set("queueSends", () => [NOW + 60_000]);
    await clock.advance(REST_MS);
    expect(sent).toEqual(["plan"]);
    expect(store.queueSends).toEqual([NOW + 60_000, NOW + REST_MS]);
  });

  test("a queued send drops the sends before Monday", async ($, on) => {
    const store: Record<string, unknown> = { queueSends: [MONDAY - 1, MONDAY] };
    const { enter } = setup(on, undefined, store);
    await start($);
    await enter($, "plan");
    await clock.advance(REST_MS);
    expect(sent).toEqual(["plan"]);
    expect(store.queueSends).toEqual([MONDAY, NOW + REST_MS]);
  });

  test("a queued box sent at the rest's end is counted in the week line", async ($, on) => {
    const { enter } = setup(on);
    await start($);
    await enter($, "plan");
    await clock.advance(REST_MS);
    expect(sent).toEqual(["plan"]);
    rig.todayRuns = [{ stdout: today(null) }];
    expect(await cogload($)).toBe("Nothing scored this hour.\nThis week: 1 rest taken, 1 queued prompt sent, 5 skips left.");
  });

  test("a queued slash command runs as a command when the rest ends", async ($, on) => {
    const { fills, ran, enter } = setup(on);
    await start($);
    await enter($, "/worth-it 249");
    await clock.advance(REST_MS);
    expect(ran).toEqual(["worth-it|249"]);
    expect(sent).toEqual([]);
    expect(fills).toEqual([""]);
    rig.todayRuns = [{ stdout: today(null) }];
    expect(await cogload($)).toBe("Nothing scored this hour.\nThis week: 1 rest taken, 1 queued prompt sent, 5 skips left.");
  });

  test("a queued box the engine refuses stays in the box, says why, and goes at the next minute", async ($, on) => {
    const { fills, toasts, enter } = setup(on);
    await start($);
    await enter($, "plan");
    rig.refusals = ["blocked: plan"];
    await clock.advance(REST_MS);
    expect(sent).toEqual([]);
    expect(fills).toEqual([]);
    expect(toasts.at(-1)).toBe("Your queued prompt did not go: a hook dropped it. It stays in the box, and goes at the next minute.");
    await clock.advance(60_000);
    expect(sent).toEqual(["plan"]);
    expect(fills).toEqual([""]);
    rig.todayRuns = [{ stdout: today(null) }];
    expect(await cogload($)).toBe("Nothing scored this hour.\nThis week: 1 rest taken, 1 queued prompt sent, 5 skips left.");
  });

  test("a queued box refused minute after minute says why once", async ($, on) => {
    const { toasts, enter } = setup(on);
    await start($);
    await enter($, "plan");
    rig.refusals = ["a hook blocked it", "a hook blocked it"];
    await clock.advance(REST_MS + 60_000);
    expect(toasts.filter((t) => t === REFUSED)).toHaveLength(1);
    await clock.advance(60_000);
    expect(sent).toEqual(["plan"]);
  });

  test("a box queued in the next rest says why again when refused", async ($, on) => {
    const store: Record<string, unknown> = {};
    const { toasts, enter } = setup(on, undefined, store);
    await start($);
    await enter($, "plan");
    rig.refusals = ["a hook blocked it"];
    await clock.advance(REST_MS + 60_000);
    expect(sent).toEqual(["plan"]);
    store.restUntil = NOW + 2 * REST_MS + 60_000;
    await enter($, "plan 2");
    rig.refusals = ["a hook blocked it"];
    await clock.advance(REST_MS);
    expect(toasts.filter((t) => t === REFUSED)).toHaveLength(2);
  });

  test("a queued box whose submit throws stays queued and says why", async ($, on) => {
    const { toasts, enter } = setup(on);
    await start($);
    await enter($, "plan");
    rig.refusals = [new Error("could not submit plan")];
    await clock.advance(REST_MS);
    expect(toasts.at(-1)).toBe("Your queued prompt did not go: Claude Code rejected it. It stays in the box, and goes at the next minute.");
    await clock.advance(60_000);
    expect(sent).toEqual(["plan"]);
  });
});

describe("active sessions", () => {
  const WARN = (n: number, single: number) =>
    single === 0
      ? `${n} active sessions in 30 min. Finish this one before the next.`
      : `${n} active sessions in 30 min, ${single} with one action. Finish this one before the next.`;
  const FRI_3 = "2026-09-18T15:03:30.000Z";
  const FRI_4 = "2026-09-18T15:04:30.000Z";
  const FRI_5 = "2026-09-18T15:05:30.000Z";
  const warnings = (toasts: string[]) => toasts.filter((text) => text.includes("active sessions"));
  // From open() on, this plugin's $.state is a second session's, empty, while the store stays shared.
  const setup = (on: On, runs: Run[], store: Record<string, unknown> = {}) => {
    const toasts: string[] = [];
    store.welcomed = true;
    engine(on, runs, [], toasts, store);
    let other: Map<string, { value: unknown; version: number }> | null = null;
    on("state.get", (_$, e, next) => (other === null ? next(e) : { value: other.get(e.key) ?? { value: undefined, version: 0 } }));
    on("state.set", (_$, e, next) => {
      if (other === null) return next(e);
      const version = (other.get(e.key)?.version ?? 0) + 1;
      other.set(e.key, { value: e.value, version });
      return { value: { isSet: true, version } };
    });
    return { toasts, open: () => (other = new Map()) };
  };

  test("a prompt in a resumed session at four active passes and warns two seconds later", async ($, on) => {
    const store: Record<string, unknown> = {};
    const { toasts } = setup(on, [live(FRI_4)], store);
    rig.turns = 7;
    await start($);
    expect(await typed($, "plan")).toEqual({ text: "plan" });
    await clock.advance(1_999);
    expect(toasts).toEqual([]);
    await clock.advance(1);
    expect(toasts).toEqual(["4 active sessions in 30 min, 2 with one action. Finish this one before the next."]);
    expect(store.overToastAt).toBe(NOW + 2_000);
  });

  test("a warning another session shows first is not shown here", async ($, on) => {
    const { toasts } = setup(on, [live(FRI_4)]);
    await start($);
    rivals.set("overToastAt", () => NOW + 1_000);
    await typed($, "plan");
    await clock.advance(2_000);
    expect(warnings(toasts)).toEqual([]);
  });

  test("three active sessions warn about nothing, whatever sessions says", async ($, on) => {
    const { toasts } = setup(on, [live("2026-09-14T15:22:30.000Z")]);
    await start($);
    await typed($, "plan");
    await clock.advance(5 * 60_000);
    expect(warnings(toasts)).toEqual([]);
  });

  test("a session with no prompt leaves the warning to the one that has it", async ($, on) => {
    const store: Record<string, unknown> = {};
    const { toasts, open } = setup(on, [live(FRI_4)], store);
    await start($);
    await clock.advance(2 * 60_000);
    expect(warnings(toasts)).toEqual([]);
    expect(store.overToastAt).toBeUndefined();
    open();
    await typed($, "plan");
    await clock.advance(2_000);
    expect(warnings(toasts)).toEqual([WARN(5, 2)]);
  });

  // The prompt goes two seconds before the minute the count first reads `active`.
  for (const [active, from, minutesAgo, expected] of [
    [4, FRI_3, 59, []],
    [4, FRI_3, 60, [WARN(4, 2)]],
    [5, FRI_4, 19, []],
    [5, FRI_4, 20, [WARN(5, 2)]],
  ] as const) {
    test(`${active} active, the last warning ${minutesAgo} minutes before the reading: ${expected.length} warnings`, async ($, on) => {
      const { toasts } = setup(on, [live(from)], { overToastAt: Date.parse(from) + 60_000 - minutesAgo * 60_000 });
      await start($);
      await clock.advance(58_000);
      await typed($, "plan");
      await clock.advance(2_000);
      await turn($);
      expect(warnings(toasts)).toEqual([...expected]);
    });
  }

  test("the latch a 0.15.0 session keeps moving does not stop the warning", async ($, on) => {
    const { toasts } = setup(on, [live(FRI_4)], { overSeenAt: Date.parse(FRI_4) });
    await start($);
    await typed($, "plan");
    await clock.advance(2_000);
    expect(warnings(toasts)).toEqual([WARN(4, 2)]);
  });

  // The count reaches four at 15:04:30, three minutes after a prompt at 15:01:30.
  for (const [name, promptAt, expected] of [
    ["three minutes", 60_000, [WARN(4, 2)]],
    ["three minutes and a millisecond", 59_999, []],
  ] as const) {
    test(`a count first at four ${name} after the prompt: ${expected.length} warnings`, async ($, on) => {
      const { toasts } = setup(on, [live("2026-09-18T15:00:30.000Z")]);
      await start($);
      await clock.advance(promptAt);
      await typed($, "plan");
      await clock.set(Date.parse(FRI_4));
      expect(warnings(toasts)).toEqual([...expected]);
    });
  }

  test("a second prompt ten minutes after the first, still at five, warns no more", async ($, on) => {
    const { toasts } = setup(on, [live(HEATING_20)]);
    await start($);
    await typed($, "plan");
    await clock.advance(2_000 + 10 * 60_000);
    await typed($, "next");
    await clock.advance(2_000);
    expect(warnings(toasts)).toEqual([WARN(5, 0)]);
  });

  test("a fifth session within three minutes of a prompt that four kept quiet warns", async ($, on) => {
    const { toasts } = setup(on, [live(FRI_4)], { overToastAt: Date.parse(FRI_4) - 30 * 60_000 });
    await start($);
    await typed($, "plan");
    await clock.advance(2_000);
    expect(warnings(toasts)).toEqual([]);
    await clock.advance(58_000);
    expect(warnings(toasts)).toEqual([WARN(5, 2)]);
  });

  for (const [name, fields, kind, store] of [
    ["a bridge prompt", {}, "bridge", {}],
    ["a prompt held by a rest", {}, "composer", { restUntil: Date.parse(FRI_4) + REST_MS }],
    ["a reading six minutes old", { asOf: "2026-09-18T14:58:30.000Z" }, "composer", {}],
    ["a reading without activeSessions", { activeSessions: undefined }, "composer", {}],
    ["a reading without singleActionSessions", { singleActionSessions: undefined }, "composer", {}],
  ] as const) {
    test(`${name} warns about nothing, and no older-cogload toast shows`, async ($, on) => {
      const { toasts } = setup(on, [live(FRI_4, fields)], { ...store });
      await start($);
      await typed($, "plan", kind);
      await clock.advance(3 * 60_000);
      expect(warnings(toasts)).toEqual([]);
      expect(toasts).not.toContain("cogload is older than this plugin: bun add -g @drakulavich/cogload@latest");
    });
  }

  test("a fresh session's first prompt with three others passes", async ($, on) => {
    setup(on, [live(FRI_3)]);
    await start($);
    expect(await typed($, "plan")).toEqual({ text: "plan" });
  });

  for (const [name, asOf, columns, store, shown] of [
    ["five at 40 columns", HEATING_20, 40, { spent: REST_1541 }, "● Heating · 5 sessions · active for 25m"],
    ["five at 39 columns", HEATING_20, 39, { spent: REST_1541 }, "● Heating · 5 sessions"],
    ["three", FRI_3, 50, { spent: REST_1541 }, "● Calm · active for 5m"],
    [
      "five during a rest",
      HEATING_20,
      50,
      { restUntil: Date.parse(HEATING_20) + 5 * 60_000 },
      `● Heating · rest until ${hm("2026-09-18T15:25:30.000Z")} (5 min)`,
    ],
  ] as const) {
    test(`the band with ${name}`, async ($, on) => {
      setup(on, [live(asOf)], { ...store });
      await start($);
      expect(await band($, { bodyColumns: columns })).toBe(shown);
    });
  }

  // Monday 15:20:30 prints five active; the same line six minutes old shows none.
  test("a reading six minutes old shows no count", async ($, on) => {
    setup(on, [edited("2026-09-14T15:20:30.000Z", { asOf: "2026-09-14T15:14:30.000Z" })]);
    await clock.set(Date.parse("2026-09-14T15:20:30.000Z"));
    await start($);
    expect(await band($)).toBe("● Calm · active for 6h00");
  });

  for (const [asOf, expected] of [
    [FRI_5, "5 active sessions in 30 min, 2 with one action. Finish this one before the next."],
    [HEATING_20, "5 active sessions in 30 min. Finish this one before the next."],
  ] as const) {
    test(`the warning at ${asOf} names the sessions with one action`, async ($, on) => {
      const { toasts } = setup(on, [live(asOf)]);
      await start($);
      await typed($, "plan");
      await clock.advance(2_000);
      expect(warnings(toasts)).toEqual([expected]);
    });
  }

  for (const [name, overToastAt, runs] of [
    ["armed runs cogload two seconds after the prompt", undefined, 2],
    ["exactly twenty minutes old runs cogload two seconds after the prompt", Date.parse(FRI_3) - 20 * 60_000, 2],
    ["ten minutes old runs nothing before the minute", Date.parse(FRI_3) - 10 * 60_000, 1],
  ] as const) {
    test(`a latch ${name}`, async ($, on) => {
      setup(on, [live(FRI_3)], overToastAt === undefined ? {} : { overToastAt });
      await start($);
      await typed($, "plan");
      await clock.advance(59_000);
      expect(runCount).toBe(runs);
    });
  }

  // From 15:02:30 the count reads three at 15:03:30 and four at 15:04:30, inside three minutes of the prompt.
  test("a fresh reading an older plugin stores stops neither the warning nor the count", async ($, on) => {
    const store: Record<string, unknown> = {};
    const { toasts } = setup(on, [live("2026-09-18T15:02:30.000Z")], store);
    await start($);
    await typed($, "plan");
    await clock.advance(110_000);
    store.reading = JSON.parse(recorded(FRI_3));
    await clock.advance(10_000);
    expect(warnings(toasts)).toEqual([WARN(4, 2)]);
    expect(await band($)).toContain("4 sessions");
  });
});
