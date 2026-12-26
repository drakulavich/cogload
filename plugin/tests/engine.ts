import type { On } from "claude-code";
import { mock } from "claude-code/testing";
import type { Engine } from "claude-code/testing";
import { expect } from "claude-code/testing";
import { AFTER_A_BREAK, BUSY_WEEK, TWO_STREAKS } from "./status-recording";

export const SURFACES = ["terminal", "desktop"] as const;
export const ENGINE_BAND = "engine band";
export const DAY_MS = 24 * 60 * 60_000;
export const HOME = "/Users/tester";
export const BIN = `${HOME}/.bun/bin/cogload`;
export const iso = (ms: number) => new Date(ms).toISOString();
export const RECORDED: Record<string, string> = { ...BUSY_WEEK, ...TWO_STREAKS };
// `cogload status` as cogload printed it at this asOf.
export const recorded = (asOf: string): string => {
  const line = RECORDED[asOf];
  if (line === undefined) throw new Error(`no recording at ${asOf}: add the moment to tests/status/recordings.ts`);
  return line;
};
export const read = (asOf: string): Partial<Answer> => ({ stdout: recorded(asOf) });
// A recording with fields cogload never prints this way.
export const edited = (asOf: string, fields: Record<string, unknown>): Partial<Answer> => ({
  stdout: `${JSON.stringify({ ...JSON.parse(recorded(asOf)), ...fields })}\n`,
});
export const MOMENTS = Object.keys(RECORDED).sort();
// From this asOf on, each run answers the last line cogload printed by the clock's time, with these fields changed.
export const live = (from: string, fields: Record<string, unknown> = {}): Live =>
  Object.assign(() => edited(MOMENTS.findLast((at) => Date.parse(at) <= clock.now() && clock.now() - Date.parse(at) < 60_000) ?? iso(clock.now()), fields), {
    from,
  });
export const CALM_20 = "2026-09-14T09:19:30.000Z";
export const CALM_37 = "2026-09-14T09:36:30.000Z";
export const CALM_DUE = "2026-09-14T09:40:30.000Z";
export const CALM_45 = "2026-09-14T09:44:30.000Z";
export const FRIED = "2026-09-14T12:38:30.000Z";
export const AFTER = "2026-09-14T15:25:30.000Z";
export const WARMING_10 = "2026-09-18T15:10:30.000Z";
export const HEATING_20 = "2026-09-18T15:20:30.000Z";
export const HEATING_37 = "2026-09-18T15:37:30.000Z";
export const EMPTY_DAY = "2026-09-16T10:00:30.000Z";
export const FIRST_DUE = "2026-09-21T09:40:30.000Z";
// The clock starts at the asOf of the first line cogload printed as it is, or at CALM_20 with none.
export let NOW = 0;
export const startOf = (runs: Run[]): number => {
  for (const run of runs) {
    if (typeof run === "function" && "from" in run) return Date.parse(run.from);
    const stdout = typeof run === "object" && "stdout" in run ? run.stdout : undefined;
    if (stdout !== undefined && (stdout === AFTER_A_BREAK || Object.values(RECORDED).includes(stdout))) return Date.parse(JSON.parse(stdout).asOf);
  }
  return Date.parse(CALM_20);
};
export type Answer = { exitCode: number; stdout: string; stderr?: string };
export type Live = (() => Partial<Answer>) & { from: string };
export type Run = Partial<Answer> | "not found" | "timeout" | Promise<Answer> | Live | (() => Partial<Answer>);
export let clock: ReturnType<typeof mock.clock>;
export let runCount = 0;
export let commands: string[] = [];
// What a test sets after engine(): an importing file cannot assign to a binding.
export const rig: {
  todayRuns: Run[];
  binRuns: Run[];
  restHangs: boolean;
  // The engine's `focus` as `$.state.get` answers it.
  focus: string | undefined;
  notifyDeny: string | undefined;
  // What the engine answers the plugin's next own prompt with, in place of entering it.
  refusals: (string | Error)[];
  // What `$.session.turns()` answers: the user prompts the session has sent.
  turns: number;
} = { todayRuns: [], binRuns: [], restHangs: false, focus: "blurred", notifyDeny: undefined, refusals: [], turns: 0 };
export let calls: string[][] = [];
// Each `cogload rest` and `cogload focus` run, apart from the status runs; restHangs keeps every one of them running.
export let rests: string[][] = [];
export let paths: (string | undefined)[] = [];
export let sent: string[] = [];
export let notes: string[] = [];
export let toastTimeouts: (number | undefined)[] = [];
// Another session's write, landed once just before the plugin's next write of that key.
export let rivals = new Map<string, (value: unknown) => unknown>();
// Keys whose next writes never resolve, as a store stuck on a full disk.
export let stuck = new Set<string>();
// The engine beneath the plugin: each queued answer is one `cogload status` run, or one `cogload today --json` from todayRuns; binRuns answers BIN.
export const engine = (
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
  rig.todayRuns = [];
  rig.binRuns = [];
  calls = [];
  rests = [];
  rig.restHangs = false;
  rig.focus = "blurred";
  paths = [];
  sent = [];
  notes = [];
  toastTimeouts = [];
  rig.notifyDeny = undefined;
  rig.refusals = [];
  rig.turns = 0;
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
    const refusal = e.origin.kind === "plugin" ? rig.refusals.shift() : undefined;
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
    if (rig.notifyDeny !== undefined) return { deny: rig.notifyDeny };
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
  on("session.turns", () => ({ value: rig.turns }));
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
  on("state.get", { plugin: "engine", key: "focus" }, () => ({ value: { value: rig.focus, version: 1 } }));
  on("process.run", async (_$, e) => {
    if (e.argv[1] === "rest" || e.argv[1] === "focus") {
      rests.push([...e.argv]);
      if (rig.restHangs) await new Promise(() => {});
      return { value: { exitCode: 0, stdout: "", stderr: "", isStdoutTruncated: false, isStderrTruncated: false } };
    }
    calls.push([...e.argv]);
    paths.push(e.init?.env?.PATH);
    const isToday = e.argv[1] === "today";
    const isBin = e.argv[0] !== "cogload";
    expect(e.argv).toEqual([isBin ? BIN : "cogload", ...(isToday ? ["today", "--json"] : ["status"])]);
    if (!isToday && !isBin) runCount++;
    const queue = isBin ? rig.binRuns : isToday ? rig.todayRuns : runs;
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
export const start = async ($: Engine) => {
  await $.session.start({ cwd: "/", surface: "terminal", isInteractive: true });
  await clock.advance(0);
};
export const turnOnly = ($: Engine, agentId?: string) =>
  $.turn.complete({ answer: "", durationMs: 1, isAborted: false, turnId: "t", reason: "answer", ...(agentId === undefined ? {} : { agentId }) });
export const turnStart = ($: Engine, agentId?: string) => $.turn.start({ text: "", turnId: "t", ...(agentId === undefined ? {} : { agentId }) });
export const turn = async ($: Engine) => {
  await turnOnly($);
  await clock.advance(0);
};
export const mount = ($: Engine, props: { bodyColumns?: number; hasSurvey?: boolean } = {}, surface: (typeof SURFACES)[number] = "terminal") =>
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
export const band = async (...args: Parameters<typeof mount>) => {
  const texts = await (await mount(...args)).findAll({ type: "Text" });
  return texts
    .map((t) => t.text)
    .filter((t) => t !== ENGINE_BAND)
    .join("");
};
export const REST_MS = 10 * 60_000;
export const hhmm = (ms: number) => new Date(ms).toTimeString().slice(0, 5);
export const hm = (at: string) => hhmm(Date.parse(at));
export const REST_0940 = "2026-09-14T09:40:00.000Z";
export const REST_1541 = "2026-09-18T15:41:00.000Z";
export const PHRASES = [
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
export const DROP = (until: number, { n = 0 }: { n?: number } = {}) => ({
  drop: `Queued for ${hhmm(until)}. ${PHRASES[n]} ${Math.ceil((until - clock.now()) / 60_000)} min left. ${QUEUED}`,
});
export const SHORT = "A skip needs a reason of three words or more.";
export const BACK = 'Your prompt is back in the box: to send it, add "skip: <reason>" as its last line.';
export const QUEUED = "It stays in the box, and goes as it reads then.";
export const PAST = (until: number) =>
  `The person is on a rest until ${hhmm(until)}. This prompt came from their phone through Remote Control, which the rest lets through. Begin your reply with one short line saying it went past the rest, then answer as usual.`;
export const LIFTED = "The person just lifted their rest with this skip line, and nothing else was sent. Reply with one short line saying the rest is lifted.";
export const cogload = async ($: Engine) => {
  const { text } = await $.command.run({
    command: "cogload",
    args: "",
    origin: { kind: "composer" },
    presentation: { isFullscreen: false, columns: 100 },
  });
  if (text === undefined) throw new Error("/cogload gave no text");
  return text;
};
export const typed = ($: Engine, text: string, kind: "composer" | "bridge" = "composer") => $.prompt.submit({ text, wait: false, origin: { kind } });
export const TUESDAY_20 = "2026-09-15T10:19:30.000Z";
export const TUESDAY_DUE = "2026-09-15T10:40:30.000Z";
export const TUESDAY = Date.parse(TUESDAY_DUE);
// Local time, as the plugin counts the week: Tuesday's asOf is Tuesday 2026-09-15 in any zone from UTC-10 to UTC+13.
export const MONDAY = new Date(2026, 8, 14).getTime();
export const HOUR = 60 * 60_000;
export const skipsAt = (...ats: number[]) => ats.map((at) => ({ at, reason: "prod is down" }));
export const FIVE = skipsAt(...[1, 2, 3, 4, 5].map((h) => MONDAY + h * HOUR));
export const EMPTY = (until: number) => ({
  drop: `The powerbank is empty until Monday: 5 skips this week. ${Math.ceil((until - clock.now()) / 60_000)} min left. Your prompt is back in the box.`,
});
export const METRICS = {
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
export const NO_PARTS = { parallel: 0, pace: 0, supervision: 0, reading: 0, streak: 0, late: 0 };
// `cogload today --json`: the day, with `live` the last sixty minutes.
export const today = (live: Record<string, unknown> | null, score: Record<string, unknown> = {}) =>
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
export const FRIDAY = Date.parse(HEATING_20);
export const explain = async ($: Engine, on: On, answer: Run, store: Record<string, unknown> = {}) => {
  engine(on, [read(HEATING_20)], [], [], { welcomed: true, ...store });
  rig.todayRuns = [answer];
  await start($);
  return await cogload($);
};
export const WELCOME = "Keep your head cold. The dot above the prompt shows how hot this hour runs.";
export const MISSING = "cogload is not on Claude Code's PATH: bun add -g @drakulavich/cogload";
export const OLDER = "cogload is older than this plugin: bun add -g @drakulavich/cogload@latest";
export const STATUS = ["cogload", "status"];
export const TODAY = ["cogload", "today", "--json"];
export const expectNoHome = (texts: (string | undefined)[]) => {
  for (const text of texts) expect(text).not.toContain(HOME);
};
