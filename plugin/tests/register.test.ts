import type { On } from "claude-code";
import { describe, expect, mock, test } from "claude-code/testing";
import type { Engine } from "claude-code/testing";
import { AFTER_A_BREAK, BUSY_WEEK, TWO_STREAKS } from "./status-recording";

const SURFACES = ["terminal", "desktop"] as const;
const ENGINE_BAND = "engine band";
const DAY_MS = 24 * 60 * 60_000;
const HOME = "/Users/tester";
const BIN = `${HOME}/.bun/bin/cogload`;

const iso = (ms: number) => new Date(ms).toISOString();

const RECORDED: Record<string, string> = { ...BUSY_WEEK, ...TWO_STREAKS };
// `cogload status` as cogload printed it at this asOf.
const recorded = (asOf: string): string => {
  const line = RECORDED[asOf];
  if (line === undefined) throw new Error(`no recording at ${asOf}: add the moment to tests/status/recordings.ts`);
  return line;
};
const read = (asOf: string): Partial<Answer> => ({ stdout: recorded(asOf) });
// A recording with fields cogload never prints this way.
const edited = (asOf: string, fields: Record<string, unknown>): Partial<Answer> => ({
  stdout: `${JSON.stringify({ ...JSON.parse(recorded(asOf)), ...fields })}\n`,
});
const MOMENTS = Object.keys(RECORDED).sort();
// From this asOf on, each run answers the last line cogload printed by the clock's time, with these fields changed.
const live = (from: string, fields: Record<string, unknown> = {}): Live =>
  Object.assign(() => edited(MOMENTS.findLast((at) => Date.parse(at) <= clock.now() && clock.now() - Date.parse(at) < 60_000) ?? iso(clock.now()), fields), {
    from,
  });
const CALM_20 = "2026-09-14T09:19:30.000Z";
const CALM_37 = "2026-09-14T09:36:30.000Z";
const CALM_DUE = "2026-09-14T09:40:30.000Z";
const CALM_45 = "2026-09-14T09:44:30.000Z";
const FRIED = "2026-09-14T12:38:30.000Z";
const AFTER = "2026-09-14T15:25:30.000Z";
const WARMING_10 = "2026-09-18T15:10:30.000Z";
const HEATING_20 = "2026-09-18T15:20:30.000Z";
const HEATING_37 = "2026-09-18T15:37:30.000Z";
const EMPTY_DAY = "2026-09-16T10:00:30.000Z";
const FIRST_DUE = "2026-09-21T09:40:30.000Z";
// The clock starts at the asOf of the first line cogload printed as it is, or at CALM_20 with none.
let NOW = 0;
const startOf = (runs: Run[]): number => {
  for (const run of runs) {
    if (typeof run === "function" && "from" in run) return Date.parse(run.from);
    const stdout = typeof run === "object" && "stdout" in run ? run.stdout : undefined;
    if (stdout !== undefined && (stdout === AFTER_A_BREAK || Object.values(RECORDED).includes(stdout))) return Date.parse(JSON.parse(stdout).asOf);
  }
  return Date.parse(CALM_20);
};

type Answer = { exitCode: number; stdout: string; stderr?: string };
type Live = (() => Partial<Answer>) & { from: string };
type Run = Partial<Answer> | "not found" | "timeout" | Promise<Answer> | Live | (() => Partial<Answer>);

let clock: ReturnType<typeof mock.clock>;
let runCount = 0;
let commands: string[] = [];
let todayRuns: Run[] = [];
let binRuns: Run[] = [];
let calls: string[][] = [];
// Each `cogload rest` and `cogload focus` run, apart from the status runs; restHangs keeps every one of them running.
let rests: string[][] = [];
let restHangs = false;
// The engine's `focus` as `$.state.get` answers it.
let focus: string | undefined = "blurred";
let paths: (string | undefined)[] = [];
let sent: string[] = [];
let notes: string[] = [];
let toastTimeouts: (number | undefined)[] = [];
let notifyDeny: string | undefined;
// What the engine answers the plugin's next own prompt with, in place of entering it.
let refusals: (string | Error)[] = [];
// What `$.session.turns()` answers: the user prompts the session has sent.
let turns = 0;
// Another session's write, landed once just before the plugin's next write of that key.
let rivals = new Map<string, (value: unknown) => unknown>();
// Keys whose next writes never resolve, as a store stuck on a full disk.
let stuck = new Set<string>();

// The engine beneath the plugin: each queued answer is one `cogload status` run, or one `cogload today --json` from todayRuns; binRuns answers BIN.
const engine = (
  on: On,
  runs: Run[],
  logs: string[] = [],
  toasts: string[] = [],
  store: Record<string, unknown> = {},
  env: Record<string, string> = { HOME },
) => {
  NOW = startOf(runs);
  clock = mock.clock(on, { now: NOW });
  mock.env(on, env);
  runCount = 0;
  commands = [];
  todayRuns = [];
  binRuns = [];
  calls = [];
  rests = [];
  restHangs = false;
  focus = "blurred";
  paths = [];
  sent = [];
  notes = [];
  toastTimeouts = [];
  notifyDeny = undefined;
  refusals = [];
  turns = 0;
  rivals = new Map();
  stuck = new Set();
  // A key the test put in the store stands at version 1; each write takes a version no key has held.
  const versions: Record<string, number> = {};
  let written = 1;
  const version = (key: string) => (key in store ? (versions[key] ?? 1) : 0);
  const write = (key: string, value: unknown) => {
    store[key] = value;
    versions[key] = ++written;
  };
  on("store.get", (_$, e) => (e.isVersioned ? { value: store[e.key], version: version(e.key) } : { value: store[e.key] }));
  on("store.set", (_$, e) => {
    if (stuck.has(e.key)) return new Promise<never>(() => {});
    const rival = rivals.get(e.key);
    rivals.delete(e.key);
    if (rival !== undefined) write(e.key, rival(store[e.key]));
    if (e.ifVersion === undefined) {
      write(e.key, e.value);
      return { value: undefined };
    }
    const isSet = e.ifVersion === version(e.key);
    if (isSet) write(e.key, e.value);
    return { value: { isSet, version: version(e.key) } };
  });
  on("store.delete", (_$, e) => {
    delete store[e.key];
    delete versions[e.key];
    return { value: undefined };
  });
  on("prompt.submit", (_$, e) => {
    const refusal = e.origin.kind === "plugin" ? refusals.shift() : undefined;
    if (refusal instanceof Error) throw refusal;
    if (refusal !== undefined) return { drop: refusal };
    if (e.origin.kind === "plugin") sent.push(e.text);
    return e.context ? { text: e.text, context: e.context } : { text: e.text };
  });
  on("command.register", (_$, e) => {
    commands.push(e.name);
    return { value: { command: e.name } };
  });
  on("ui.notify", (_$, e) => {
    if (notifyDeny !== undefined) return { deny: notifyDeny };
    notes.push(e.text);
    return { value: { isSent: true, channel: "iterm2" } };
  });
  on("ui.toast", (_$, e) => {
    toasts.push(e.text);
    toastTimeouts.push(e.timeoutMs);
    return { value: undefined };
  });
  on("session.start", () => ({ cwd: "/" }));
  on("config.set", (_$, e) => ({ value: e.value }));
  on("session.turns", () => ({ value: turns }));
  on("turn.start", (_$, e) => ({ turnId: e.turnId }));
  on("turn.complete", () => ({ text: "" }));
  on("ui.log", (_$, e) => {
    logs.push(e.text);
    return { value: undefined };
  });
  on("ui.render", { component: "AbovePrompt" }, ($, e) => {
    const { Text } = $.ui.resolve(e);
    return Text({ children: ENGINE_BAND });
  });
  on("state.get", { plugin: "engine", key: "focus" }, () => ({ value: { value: focus, version: 1 } }));
  on("process.run", async (_$, e) => {
    if (e.argv[1] === "rest" || e.argv[1] === "focus") {
      rests.push([...e.argv]);
      if (restHangs) await new Promise(() => {});
      return { value: { exitCode: 0, stdout: "", stderr: "", isStdoutTruncated: false, isStderrTruncated: false } };
    }
    calls.push([...e.argv]);
    paths.push(e.init?.env?.PATH);
    const isToday = e.argv[1] === "today";
    const isBin = e.argv[0] !== "cogload";
    expect(e.argv).toEqual([isBin ? BIN : "cogload", ...(isToday ? ["today", "--json"] : ["status"])]);
    if (!isToday && !isBin) runCount++;
    const queue = isBin ? binRuns : isToday ? todayRuns : runs;
    const run = typeof queue[0] === "function" ? queue[0]() : queue.shift();
    if (run === undefined || run === "not found") return { deny: "cogload: command not found" };
    if (run === "timeout") {
      await clock.advance(10_000);
      return { deny: "cogload: still running" };
    }
    return {
      value: {
        exitCode: 0,
        stdout: "",
        stderr: "",
        isStdoutTruncated: false,
        isStderrTruncated: false,
        ...(await run),
      },
    };
  });
};

// The plugin's run outlives the hook, so each helper lets it settle.
const start = async ($: Engine) => {
  await $.session.start({ cwd: "/", surface: "terminal", isInteractive: true });
  await clock.advance(0);
};
const turnOnly = ($: Engine, agentId?: string) =>
  $.turn.complete({ answer: "", durationMs: 1, isAborted: false, turnId: "t", reason: "answer", ...(agentId === undefined ? {} : { agentId }) });
const turnStart = ($: Engine, agentId?: string) => $.turn.start({ text: "", turnId: "t", ...(agentId === undefined ? {} : { agentId }) });
const turn = async ($: Engine) => {
  await turnOnly($);
  await clock.advance(0);
};

const mount = ($: Engine, props: { bodyColumns?: number; hasSurvey?: boolean } = {}, surface: (typeof SURFACES)[number] = "terminal") =>
  $.ui.mount({
    plugin: "cognitive-load",
    surface,
    component: "AbovePrompt",
    props: {
      hasSurvey: false,
      isCollapsed: false,
      isWorking: false,
      maxRows: 3,
      bodyColumns: 100,
      scroll: { offset: 0, bodyRows: 40 },
      view: {},
      ...props,
    },
  });

const band = async (...args: Parameters<typeof mount>) => {
  const texts = await (await mount(...args)).findAll({ type: "Text" });
  return texts
    .map((t) => t.text)
    .filter((t) => t !== ENGINE_BAND)
    .join("");
};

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

const REST_MS = 10 * 60_000;
const hhmm = (ms: number) => new Date(ms).toTimeString().slice(0, 5);
const hm = (at: string) => hhmm(Date.parse(at));
const REST_0940 = "2026-09-14T09:40:00.000Z";
const REST_1541 = "2026-09-18T15:41:00.000Z";
const PHRASES = [
  "Stand up and stretch.",
  "Water, then a window.",
  "Look at something far away.",
  "Walk to the kitchen and back.",
  "Roll your shoulders, unclench your jaw.",
  "Close your eyes for a minute.",
  "Breathe out slower than you breathe in.",
  "Step outside for a minute.",
  "The code will wait.",
];
const DROP = (until: number, { n = 0 }: { n?: number } = {}) => ({
  drop: `Queued for ${hhmm(until)}. ${PHRASES[n]} ${Math.ceil((until - clock.now()) / 60_000)} min left. ${QUEUED}`,
});
const SHORT = "A skip needs a reason of three words or more.";
const BACK = 'Your prompt is back in the box: to send it, add "skip: <reason>" as its last line.';
const QUEUED = "It stays in the box, and goes as it reads then.";
const PAST = (until: number) =>
  `The person is on a rest until ${hhmm(until)}. This prompt came from their phone through Remote Control, which the rest lets through. Begin your reply with one short line saying it went past the rest, then answer as usual.`;
const LIFTED = "The person just lifted their rest with this skip line, and nothing else was sent. Reply with one short line saying the rest is lifted.";
const cogload = async ($: Engine) => {
  const { text } = await $.command.run({
    command: "cogload",
    args: "",
    origin: { kind: "composer" },
    presentation: { isFullscreen: false, columns: 100 },
  });
  if (text === undefined) throw new Error("/cogload gave no text");
  return text;
};
const typed = ($: Engine, text: string, kind: "composer" | "bridge" = "composer") => $.prompt.submit({ text, wait: false, origin: { kind } });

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
    notifyDeny = "notifications are off";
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

const TUESDAY_20 = "2026-09-15T10:19:30.000Z";
const TUESDAY_DUE = "2026-09-15T10:40:30.000Z";
const TUESDAY = Date.parse(TUESDAY_DUE);
// Local time, as the plugin counts the week: Tuesday's asOf is Tuesday 2026-09-15 in any zone from UTC-10 to UTC+13.
const MONDAY = new Date(2026, 8, 14).getTime();
const HOUR = 60 * 60_000;
const skipsAt = (...ats: number[]) => ats.map((at) => ({ at, reason: "prod is down" }));
const FIVE = skipsAt(...[1, 2, 3, 4, 5].map((h) => MONDAY + h * HOUR));
const EMPTY = (until: number) => ({
  drop: `The powerbank is empty until Monday: 5 skips this week. ${Math.ceil((until - clock.now()) / 60_000)} min left. Your prompt is back in the box.`,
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

const METRICS = {
  sessions: 1,
  prompts: 0,
  reports: 0,
  outputTokens: 0,
  interrupts: 0,
  rejects: 0,
  questions: 0,
  plans: 0,
  modeSwitches: 0,
  decisions: 0,
  contextSwitches: 0,
  activeMin: 60,
  streakMin: 0,
  lateNight: false,
};
const NO_PARTS = { parallel: 0, pace: 0, supervision: 0, reading: 0, streak: 0, late: 0 };

// `cogload today --json`: the day, with `live` the last sixty minutes.
const today = (live: Record<string, unknown> | null, score: Record<string, unknown> = {}) =>
  `${JSON.stringify({
    date: "2026-10-03",
    peak: 81,
    mean: 40,
    activeMin: 375,
    presence: null,
    buckets: [],
    asOf: "2026-10-03T09:59:30.000Z",
    live: live && {
      ...METRICS,
      ...live,
      score: { index: 80, level: "Heating", parts: NO_PARTS, capped: [], top: "supervision", ...score },
    },
  })}\n`;

// Friday, so this week holds rests from Tuesday on.
const FRIDAY = Date.parse(HEATING_20);
const explain = async ($: Engine, on: On, answer: Run, store: Record<string, unknown> = {}) => {
  engine(on, [read(HEATING_20)], [], [], { welcomed: true, ...store });
  todayRuns = [answer];
  await start($);
  return await cogload($);
};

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

const WELCOME = "Keep your head cold. The dot above the prompt shows how hot this hour runs.";
const MISSING = "cogload is not on Claude Code's PATH: bun add -g @drakulavich/cogload";
const OLDER = "cogload is older than this plugin: bun add -g @drakulavich/cogload@latest";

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

const STATUS = ["cogload", "status"];
const TODAY = ["cogload", "today", "--json"];
const expectNoHome = (texts: (string | undefined)[]) => {
  for (const text of texts) expect(text).not.toContain(HOME);
};

describe("cogload in ~/.bun/bin", () => {
  test("without cogload on the PATH, the band draws from ~/.bun/bin", async ($, on) => {
    const logs: string[] = [];
    const toasts: string[] = [];
    engine(on, ["not found"], logs, toasts, { welcomed: true });
    binRuns = [read(CALM_20)];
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
      binRuns = [read(CALM_20)];
      await start($);
      expect(paths).toEqual([undefined, path]);
    });
  }

  test("without cogload on the PATH, /cogload reads from ~/.bun/bin", async ($, on) => {
    const logs: string[] = [];
    const toasts: string[] = [];
    engine(on, [read(HEATING_20)], logs, toasts, { welcomed: true, rests: [FRIDAY - DAY_MS] });
    todayRuns = ["not found"];
    binRuns = [{ stdout: today({ sessions: 5 }, { capped: ["parallel"] }) }];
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
      binRuns = [read(CALM_20)];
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
    todayRuns = [{ stdout: today(null) }];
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
    todayRuns = [{ stdout: today(null) }];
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
    todayRuns = [{ stdout: today(null) }];
    expect(await cogload($)).toBe("Nothing scored this hour.\nThis week: 1 rest taken, 1 queued prompt sent, 5 skips left.");
  });

  test("a queued box the engine refuses stays in the box, says why, and goes at the next minute", async ($, on) => {
    const { fills, toasts, enter } = setup(on);
    await start($);
    await enter($, "plan");
    refusals = ["blocked: plan"];
    await clock.advance(REST_MS);
    expect(sent).toEqual([]);
    expect(fills).toEqual([]);
    expect(toasts.at(-1)).toBe("Your queued prompt did not go: a hook dropped it. It stays in the box, and goes at the next minute.");
    await clock.advance(60_000);
    expect(sent).toEqual(["plan"]);
    expect(fills).toEqual([""]);
    todayRuns = [{ stdout: today(null) }];
    expect(await cogload($)).toBe("Nothing scored this hour.\nThis week: 1 rest taken, 1 queued prompt sent, 5 skips left.");
  });

  test("a queued box refused minute after minute says why once", async ($, on) => {
    const { toasts, enter } = setup(on);
    await start($);
    await enter($, "plan");
    refusals = ["a hook blocked it", "a hook blocked it"];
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
    refusals = ["a hook blocked it"];
    await clock.advance(REST_MS + 60_000);
    expect(sent).toEqual(["plan"]);
    store.restUntil = NOW + 2 * REST_MS + 60_000;
    await enter($, "plan 2");
    refusals = ["a hook blocked it"];
    await clock.advance(REST_MS);
    expect(toasts.filter((t) => t === REFUSED)).toHaveLength(2);
  });

  test("a queued box whose submit throws stays queued and says why", async ($, on) => {
    const { toasts, enter } = setup(on);
    await start($);
    await enter($, "plan");
    refusals = [new Error("could not submit plan")];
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
    turns = 7;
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
    todayRuns = [{ stdout: "{}" }];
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
    todayRuns = [{ stdout: "{}" }];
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
      todayRuns = [{ stdout: "{}" }];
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
      todayRuns = [{ stdout: "{}" }];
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

describe("focus log", () => {
  const focusRuns = () => rests.filter((r) => r[1] === "focus");
  const ON = { options: { focusLog: true } } as const;

  test("with the focus log left off, a focused minute runs no cogload focus", async ($, on) => {
    engine(on, [read(CALM_20), read(CALM_20)], [], [], { welcomed: true });
    focus = "focused";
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
      focus = value;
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
    focus = "focused";
    restHangs = true;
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
    restHangs = true;
    await start($);
    expect(toasts).toHaveLength(1);
    expect(await typed($, "next")).toEqual(DROP(NOW + REST_MS));
    expect(await typed($, "skip: prod is down\nfix it")).toEqual({ text: "fix it" });
    expect(rests.map((r) => r[2])).toEqual(["start", "lift"]);
  });
});
