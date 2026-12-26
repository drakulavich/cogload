import { atom, read, update } from "claude-code";
import type { EngineInterface, Register, Timer } from "claude-code";

import type { Level, Status } from "../types";
import { badOf, type Hours, hoursOf, isWeekendOff, missingOf, offSince } from "./hours";

const status = atom({ plugin: "cognitive-load", key: "status" } as const, null);
const lastToast = atom({ plugin: "cognitive-load", key: "lastToast" } as const, 0);
const held = atom({ plugin: "cognitive-load", key: "held" } as const, [] as string[]);
const queued = atom({ plugin: "cognitive-load", key: "queued" } as const, false);
const refusalShown = atom({ plugin: "cognitive-load", key: "refusalShown" } as const, false);
const pending = atom({ plugin: "cognitive-load", key: "pending" } as const, 0);
const promptAt = atom({ plugin: "cognitive-load", key: "promptAt" } as const, 0);
const hereAt = atom({ plugin: "cognitive-load", key: "hereAt" } as const, 0);

const LEVELS = ["Calm", "Warming", "Heating", "Fried"] as const;
const COLOR: Record<Level, string> = { Calm: "success", Warming: "warning", Heating: "#ff8700", Fried: "red" };
const CLOCK_SKEW_MS = 60_000;
const TOAST_GAP_MS = 2100;
const TOAST_MS = 10_000;
const HELD: readonly string[] = ["composer", "bridge"];
const HOUR_MS = 60 * 60_000;
const REPEAT_MS = 20 * 60_000;
const PENDING_MS = 3 * 60_000;
const READ_AFTER_MS = 2_000;
const SKIP = /^(?:skip|override):(.*)$/i;
const SKIPS_PER_WEEK = 5;
const DECISIONS_MIN = 12;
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
const SHORT = "A skip needs a reason of three words or more.";
const EMPTY = `The powerbank is empty until Monday: ${SKIPS_PER_WEEK} skips this week.`;
const BACK = 'Your prompt is back in the box: to send it, add "skip: <reason>" as its last line.';
const QUEUED = "It stays in the box, and goes as it reads then.";
const WARNING = (n: number, single: number) =>
  `${n} active sessions in 30 min${single === 0 ? "" : `, ${single} with one action`}. Finish this one before the next.`;
const DECIDED = (n: number) => `${n} decisions this hour. Batch the questions, or let one agent wait.`;
const WELCOME = "Keep your head cold. The dot above the prompt shows how hot this hour runs.";
const MISSING = "cogload is not on Claude Code's PATH: bun add -g @drakulavich/cogload";
const NO_READING = "cogload gave no reading.";
const OLDER = "cogload is older than this plugin: bun add -g @drakulavich/cogload@latest";
const MISSING_BOUND = (missing: string) => `Active hours need ${missing} too. Pick it in /config.`;
const BAD_BOUND = (wanted: string) => `Active hours need ${wanted}. Fix it in /config.`;

const lackOf = (options: Readonly<Record<string, unknown>>): string | null => {
  const bad = badOf(options);
  if (bad !== null) return BAD_BOUND(bad);
  const missing = missingOf(options);
  return missing === null ? null : MISSING_BOUND(missing);
};
const OFF_HOURS = (end: string) => `Active hours ended at ${end}. Time to stop for today. Change them in /config.`;
const WEEKEND = "It is the weekend. Time to stop for today. Change it in /config.";
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

type Override = { at: number; reason: string };
type OffWeek = { week: number; typed: number; remote: number };
type Part = "parallel" | "pace" | "supervision" | "reading" | "streak" | "late";
type Live = {
  sessions: number;
  prompts: number;
  decisions: number;
  contextSwitches: number;
  outputTokens: number;
  streakMin: number;
  score: { index: number; level: Level; capped: Part[]; top: Part } | null;
};

const isInt = (v: unknown, min: number, max: number): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

const isIndex = (v: unknown): v is number | null => v === null || isInt(v, 0, 100);

const isInstant = (v: unknown): v is string => typeof v === "string" && ISO_INSTANT.test(v);

const decodeStatus = (stdout: string, nowMs: number): Status | null => {
  let s: unknown;
  try {
    s = JSON.parse(stdout.trim());
  } catch {
    return null;
  }
  if (typeof s !== "object" || s === null || Array.isArray(s)) return null;
  const o = s as Record<string, unknown>;
  const asOf = isInstant(o.asOf) ? Date.parse(o.asOf) : Number.NaN;
  const isLevel = o.index === null ? o.level === null : LEVELS.includes(o.level as Level);
  const isValid =
    o.schema === 1 &&
    !Number.isNaN(asOf) &&
    asOf <= nowMs + CLOCK_SKEW_MS &&
    typeof o.date === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(o.date) &&
    isInt(o.hour, 0, 23) &&
    isIndex(o.index) &&
    isIndex(o.peak) &&
    isLevel &&
    isInt(o.activeMin, 0, 1500) &&
    isInt(o.streakMin, 0, 1500) &&
    (o.restAt === null || isInstant(o.restAt)) &&
    isInt(o.restMin, 1, 60);
  return isValid
    ? {
        schema: 1,
        asOf: o.asOf as string,
        date: o.date as string,
        hour: o.hour as number,
        index: o.index as number | null,
        level: o.level as Level | null,
        peak: o.peak as number | null,
        activeMin: o.activeMin as number,
        streakMin: o.streakMin as number,
        restAt: o.restAt as string | null,
        restMin: o.restMin as number,
        activeSessions: isInt(o.activeSessions, 0, Number.MAX_SAFE_INTEGER) ? o.activeSessions : null,
        singleActionSessions: isInt(o.singleActionSessions, 0, Number.MAX_SAFE_INTEGER) ? o.singleActionSessions : null,
        decisions: isInt(o.decisions, 0, Number.MAX_SAFE_INTEGER) ? o.decisions : null,
      }
    : null;
};

// Claude Code drops a plugin's toast that comes within 2000 ms of its last one.
const toast = async ($: EngineInterface, text: string) => {
  const now = await $.clock.now();
  let at = now;
  await update($, lastToast, (last) => {
    at = Math.max(now, last + TOAST_GAP_MS);
    return at;
  });
  if (at === now) $.ui.toast(text, { timeoutMs: TOAST_MS });
  else $.clock.after(at - now, () => $.ui.toast(text, { timeoutMs: TOAST_MS }));
};

const alert = async ($: EngineInterface, text: string) => {
  await toast($, text);
  await $.ui.notify(text).catch(() => {});
};

const formatMinutes = (min: number): string => (min < 60 ? `${min}m` : `${Math.floor(min / 60)}h${String(min % 60).padStart(2, "0")}`);

const clockTime = (ms: number): string => new Date(ms).toTimeString().slice(0, 5);

const past = (until: number): string =>
  `The person is on a rest until ${clockTime(until)}. This prompt came from their phone through Remote Control, which the rest lets through. Begin your reply with one short line saying it went past the rest, then answer as usual.`;

const LIFTED = "The person just lifted their rest with this skip line, and nothing else was sent. Reply with one short line saying the rest is lifted.";

const PHRASE: Record<Part, (l: Live) => string> = {
  parallel: (l) => `${l.sessions} sessions at once`,
  pace: (l) => `${l.prompts} prompts`,
  supervision: (l) => `${l.decisions} decisions and ${l.contextSwitches} context switches`,
  reading: (l) => `${Math.round(l.outputTokens / 1000)}k output tokens`,
  streak: (l) => `a ${formatMinutes(l.streakMin)} streak`,
  late: () => "late at night",
};

const joinHeld = (list: string[]): string => list.filter((p, i) => !list.slice(i + 1).some((q) => q.includes(p))).join("\n\n");

const hourLine = (live: Live, score: NonNullable<Live["score"]>): string => {
  const head = `${score.level} ${score.index} this hour`;
  if (score.index === 0) return `${head}: you have been away.`;
  if (score.capped.length > 0) return `${head}, at the cap: ${score.capped.map((p) => PHRASE[p](live)).join(", ")}.`;
  return `${head}, mostly ${PHRASE[score.top](live)}.`;
};

type Day = { live?: Live | null };

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

const restUntil = async ($: EngineInterface, now: number): Promise<number | null> => {
  const until = await $.store.get("restUntil");
  return typeof until === "number" && now < until ? until : null;
};

// Monday 00:00 in local time, as the band shows clock times.
const weekStart = (now: number): number => {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
};

const skipsThisWeek = async ($: EngineInterface, now: number): Promise<Override[]> => {
  const list = await $.store.get("overrides");
  const since = weekStart(now);
  return Array.isArray(list) ? (list as Override[]).filter((o) => o.at >= since) : [];
};

const skipsLeft = (spent: number): string => {
  const n = Math.max(0, SKIPS_PER_WEEK - spent);
  return n === 0 ? "no skips left" : `${plural(n, "skip")} left`;
};

const newerThan = (since: number) => (list: number[]) => list.filter((at) => at > since);

const timesSince = async ($: EngineInterface, key: "rests" | "queueSends", since: number): Promise<number[]> => {
  const list = await $.store.get(key);
  return Array.isArray(list) ? newerThan(since)(list as number[]) : [];
};

const restsSince = ($: EngineInterface, since: number) => timesSince($, "rests", since);

// Sessions share the store: the write lands only while the list is as read, else it reads again.
const append = async <T>($: EngineInterface, key: "overrides" | "rests" | "queueSends", keep: (list: T[]) => T[], item: T) => {
  for (;;) {
    const { value, version } = await $.store.get(key, { isVersioned: true });
    const list = Array.isArray(value) ? keep(value as T[]) : [];
    if ((await $.store.set(key, [...list, item], { ifVersion: version })).isSet) return;
  }
};

// The counts when four or more sessions are active in a reading that is not stale.
const overOf = (s: Status, now: number): { active: number; single: number } | null => {
  const { activeSessions: active, singleActionSessions: single } = s;
  if (active === null || single === null || active < 4 || now - Date.parse(s.asOf) > STALE_MS) return null;
  return { active, single };
};

const isArmed = (toastAt: unknown, active: number, now: number): boolean => typeof toastAt !== "number" || now - toastAt >= (active >= 5 ? REPEAT_MS : HOUR_MS);

const warnIfOver = async ($: EngineInterface, s: Status) => {
  const now = await $.clock.now();
  const over = overOf(s, now);
  if (over === null) return;
  const toastAt = await $.store.get("overToastAt", { isVersioned: true });
  if (!isArmed(toastAt.value, over.active, now)) return;
  let promptAt = 0;
  await update($, pending, (at) => {
    promptAt = at;
    return 0;
  });
  if (now - promptAt > PENDING_MS) return;
  if (!(await $.store.set("overToastAt", now, { ifVersion: toastAt.version })).isSet) return;
  await toast($, WARNING(over.active, over.single));
};

const warnIfDecided = async ($: EngineInterface, s: Status) => {
  const now = await $.clock.now();
  if (s.decisions === null || s.decisions < DECISIONS_MIN || now - Date.parse(s.asOf) > STALE_MS) return;
  if (now - (await read($, promptAt)) > PENDING_MS) return;
  const toastAt = await $.store.get("decisionsToastAt", { isVersioned: true });
  if (typeof toastAt.value === "number" && now - toastAt.value < HOUR_MS) return;
  if (!(await $.store.set("decisionsToastAt", now, { ifVersion: toastAt.version })).isSet) return;
  await toast($, DECIDED(s.decisions));
};

// A streak that outlived its rest (#269) is due again a full streak after that rest ended.
const isSpent = async ($: EngineInterface, s: Status): Promise<boolean> => {
  if (s.restAt === null || (await $.store.get("spent")) !== s.restAt) return false;
  const until = await $.store.get("restUntil");
  const streakMs = Date.parse(s.restAt) - (Date.parse(s.asOf) - s.streakMin * 60_000);
  return typeof until !== "number" || Date.parse(s.asOf) < until + streakMs;
};

const startRestIfDue = async ($: EngineInterface, s: Status) => {
  const now = await $.clock.now();
  const isFried = s.level === "Fried";
  const friedAt = isFried ? await $.store.get("friedAt", { isVersioned: true }) : null;
  const isFriedDue = friedAt !== null && (typeof friedAt.value !== "number" || now - friedAt.value >= HOUR_MS);
  const isStreakDue = s.restAt !== null && Date.parse(s.asOf) >= Date.parse(s.restAt);
  if (!isStreakDue && !isFriedDue) return;
  const spent = await $.store.get("spent", { isVersioned: true });
  if (await isSpent($, s)) return;
  if (!(await $.store.set("spent", s.restAt, { ifVersion: spent.version })).isSet) return;
  if (friedAt !== null && !(await $.store.set("friedAt", now, { ifVersion: friedAt.version })).isSet) return;
  const until = now + s.restMin * 60_000;
  await $.store.set("restUntil", until);
  void logRest($, "start", now);
  await append($, "rests", newerThan(weekStart(now) - 1), now);
  await alert($, `Rest until ${clockTime(until)}. Streak ${formatMinutes(s.streakMin)}, ${s.level} ${s.index}. Press Enter now to send when it ends.`);
};

const warnIfOffHours = async ($: EngineInterface, hours: Hours) => {
  const now = await $.clock.now();
  const since = offSince(hours, now);
  if (since === null || hours === null) return;
  const warnedAt = await $.store.get("offWarnedAt", { isVersioned: true });
  if (typeof warnedAt.value === "number" && warnedAt.value >= since) return;
  if (!(await $.store.set("offWarnedAt", now, { ifVersion: warnedAt.version })).isSet) return;
  await alert($, isWeekendOff(hours, now) ? WEEKEND : OFF_HOURS(hours.end));
};

const countOf = (value: unknown, week: number): OffWeek | null =>
  typeof value === "object" && value !== null && (value as OffWeek).week === week ? (value as OffWeek) : null;

// Sessions share the key: the write lands only while the count is as read, else it reads again.
const countOffHours = async ($: EngineInterface, hours: Hours, isRemote: boolean) => {
  const now = await $.clock.now();
  if (offSince(hours, now) === null) return;
  const week = weekStart(now);
  for (;;) {
    const { value, version } = await $.store.get("offHoursPrompts", { isVersioned: true });
    // A prompt from last week that lost the race to this week's first write is dropped.
    if (typeof value === "object" && value !== null && (value as OffWeek).week > week) return;
    const old = countOf(value, week) ?? { week, typed: 0, remote: 0 };
    const counted = isRemote ? { ...old, remote: old.remote + 1 } : { ...old, typed: old.typed + 1 };
    if ((await $.store.set("offHoursPrompts", counted, { ifVersion: version })).isSet) return;
  }
};

const offHoursLine = async ($: EngineInterface, now: number): Promise<string | null> => {
  const w = countOf(await $.store.get("offHoursPrompts"), weekStart(now));
  if (w === null || w.typed + w.remote === 0) return null;
  const remote = w.remote === 0 ? "" : `, ${w.remote} of them through Remote Control`;
  return `After hours this week: ${plural(w.typed + w.remote, "prompt")}${remote}.`;
};

const toastOnce = async ($: EngineInterface, key: string, text: string) => {
  if ((await $.store.set(key, true, { ifVersion: 0 })).isSet) await toast($, text);
};

const RUN_TIMEOUT_MS = 10_000;
const REFRESH_MS = 60_000;
const STALE_MS = 5 * 60_000;
const AWAY_MS = 3.5 * 60_000;

const weekLine = async ($: EngineInterface, now: number): Promise<string | null> => {
  const rests = await restsSince($, weekStart(now) - 1);
  const skips = await skipsThisWeek($, now);
  const sends = await timesSince($, "queueSends", weekStart(now) - 1);
  if (rests.length === 0 && skips.length === 0 && sends.length === 0) return null;
  const pushed = skips.filter((o) => rests.some((at) => at <= o.at));
  const queuedSent = sends.length === 0 ? "" : `, ${plural(sends.length, "queued prompt")} sent`;
  const taken = `This week: ${plural(rests.length - pushed.length, "rest")} taken${queuedSent}`;
  const newest = skips.at(-1);
  const skipped = newest === undefined ? "" : `, ${skips.length} skipped (last: "${newest.reason}")`;
  return `${taken}${skipped}, ${skipsLeft(skips.length)}.`;
};

const spawn = async ($: EngineInterface, argv: string[], env?: Record<string, string>) => {
  const startedAt = await $.clock.now();
  try {
    return await $.process.run(argv, { timeoutMs: RUN_TIMEOUT_MS, env });
  } catch {
    return (await $.clock.now()) - startedAt >= RUN_TIMEOUT_MS ? "timeout" : "not found";
  }
};

const run = async ($: EngineInterface, args: string[]) => {
  const r = await spawn($, ["cogload", ...args]);
  if (r !== "not found") return r;
  const home = await $.env.get("HOME");
  if (home === undefined) return r;
  const bin = `${home}/.bun/bin`;
  const path = await $.env.get("PATH");
  // cogload is a `#!/usr/bin/env bun` script, and a script-installed bun sits beside it.
  return spawn($, [`${bin}/cogload`, ...args], { PATH: path ? `${bin}:${path}` : bin });
};

// Not awaited: a slow or missing cogload never holds up a rest or a prompt.
const logRest = ($: EngineInterface, event: "start" | "lift", at: number) => run($, ["rest", event, "--at", new Date(at).toISOString()]);

const FOCUS = { plugin: "engine", key: "focus" } as const;

// No value at all is as unknown as `unknown`.
const logFocus = async ($: EngineInterface) => {
  const { value } = await $.state.get(FOCUS);
  const word = value === "focused" ? "in" : value === "blurred" ? "out" : "unknown";
  await run($, ["focus", word, "--at", new Date(await $.clock.now()).toISOString()]);
};

const take = async ($: EngineInterface, s: Status) => {
  await startRestIfDue($, s);
  await update($, status, () => s);
  await warnIfDecided($, s);
  await warnIfOver($, s);
};

const isOlder = (stdout: string): boolean => {
  try {
    const o = JSON.parse(stdout.trim());
    return o?.schema === 1 && o.restAt === undefined;
  } catch {
    return false;
  }
};

const runStatus = async ($: EngineInterface): Promise<Status | null> => {
  const r = await run($, ["status"]);
  const decoded = typeof r === "string" || r.exitCode !== 0 ? null : decodeStatus(r.stdout, await $.clock.now());
  if (decoded === null) {
    const failure = typeof r === "string" ? r : r.exitCode === 0 ? "bad line" : `exit ${r.exitCode}`;
    $.ui.log(failure, { to: "debug" });
    if (failure === "not found") await toastOnce($, "missingShown", MISSING);
    if (typeof r !== "string" && r.exitCode === 0 && isOlder(r.stdout)) await toastOnce($, "olderShown", OLDER);
  }
  return decoded;
};

const refresh = async ($: EngineInterface) => {
  const decoded = await runStatus($);
  if (decoded === null) return false;
  await $.store.set("liveReading", decoded);
  await take($, decoded);
  return true;
};

// This reading is not stored: the next minute would take it as fresh and start a due rest a minute late.
const readAfterPrompt = async ($: EngineInterface) => {
  const s = await runStatus($);
  if (s === null) return;
  await warnIfDecided($, s);
  await warnIfOver($, s);
};

const markPrompt = async ($: EngineInterface) => {
  const now = await $.clock.now();
  await update($, pending, () => now);
  await update($, promptAt, () => now);
  if (isArmed(await $.store.get("overToastAt"), 5, now)) $.clock.after(READ_AFTER_MS, () => void readAfterPrompt($).catch(() => {}));
};

const sendQueued = async ($: EngineInterface, isTurnRunning: boolean) => {
  if (!(await read($, queued)) || (await restUntil($, await $.clock.now())) !== null) return;
  const { text } = await $.prompt.read();
  // A submit made during a turn waits for its end with the box still live.
  if (isTurnRunning && text.trim() !== "") return;
  await update($, queued, () => false);
  if (text.trim() === "") {
    await update($, held, () => []);
    return;
  }
  // Claude Code refuses a plugin's prompt that begins with /; a command runs through command.run.
  const command = /^\/(\S+)\s?([\s\S]*)$/.exec(text);
  const entering = command ? $.command.run({ command: command[1] ?? "", args: command[2] ?? "" }) : $.prompt.submit({ text });
  // The engine's reason can echo the prompt, so the toast names only who refused it.
  const r = await entering.then(
    (entered) => ("drop" in entered && entered.drop !== undefined ? "a hook dropped it" : null),
    () => "Claude Code rejected it",
  );
  if (r !== null) {
    await update($, queued, () => true);
    if (await read($, refusalShown)) return;
    await update($, refusalShown, () => true);
    await toast($, `Your queued prompt did not go: ${r}. It stays in the box, and goes at the next minute.`);
    return;
  }
  await update($, held, () => []);
  const now = await $.clock.now();
  await append($, "queueSends", newerThan(weekStart(now) - 1), now);
  $.clock.after(0, () => void $.prompt.fill({ text: "", mode: "replace" }));
};

// streakMin is still 0 half a minute after a prompt, so an act within restMin of the reading counts too.
const isAway = async ($: EngineInterface, s: Status, isTurnRunning: boolean): Promise<boolean> => {
  const asOf = Date.parse(s.asOf);
  if (s.streakMin > 0 || s.level === "Fried" || asOf - (await read($, hereAt)) <= s.restMin * 60_000) return false;
  return s.index === null ? !isTurnRunning : (await $.clock.now()) - asOf < AWAY_MS;
};

const markHere = async ($: EngineInterface) => {
  const now = await $.clock.now();
  await update($, hereAt, () => now);
};

const readAfterTurn = async ($: EngineInterface) => {
  const reading = (await $.store.get("liveReading")) as Status | undefined;
  if (reading !== undefined && (await isAway($, reading, true))) await take($, reading);
  else await refresh($);
};

const tick = async ($: EngineInterface, isTurnRunning: boolean) => {
  const reading = (await $.store.get("liveReading")) as Status | undefined;
  const age = reading === undefined ? Number.POSITIVE_INFINITY : (await $.clock.now()) - Date.parse(reading.asOf);
  if (reading !== undefined && (age < REFRESH_MS || (await isAway($, reading, isTurnRunning)))) return take($, reading);
  if ((await refresh($)) || age < STALE_MS) return;
  await $.store.delete("liveReading");
  await update($, status, () => null);
};

export const register: Register = (on, options) => {
  const hours = hoursOf(options);
  const lack = lackOf(options);
  const isFocusLogged = options.focusLog === true;
  let minute: Timer | null = null;
  let isTurnRunning = false;
  // Not awaited: the engine holds the turn until these hooks return.
  on("session.start", async ($, e, next) => {
    const result = await next(e);
    await $.command.register({
      name: "cogload",
      description: "What drives this hour's load, and the week's rests and skips",
    });
    toastOnce($, "welcomed", WELCOME)
      .then(() => (lack === null ? undefined : toast($, lack)))
      .catch(() => {})
      .then(() => refresh($))
      .catch(() => {});
    minute?.cancel();
    minute = $.clock.every(REFRESH_MS, () => {
      if (isFocusLogged) logFocus($).catch(() => {});
      sendQueued($, isTurnRunning)
        .catch(() => {})
        .then(() => tick($, isTurnRunning))
        .catch(() => {});
    });
    return result;
  });

  on("turn.start", ($, e, next) => {
    if (e.agentId === undefined) isTurnRunning = true;
    return next(e);
  });

  on("turn.complete", async ($, e, next) => {
    if (e.agentId === undefined) isTurnRunning = false;
    const result = await next(e);
    // cogload skips subagent transcripts, so a subagent's turn never changes the reading.
    if (e.agentId === undefined) readAfterTurn($).catch(() => {});
    return result;
  });

  on("command.run", async ($, e, next) => {
    if (HELD.includes(e.origin.kind)) await markHere($);
    return next(e);
  });

  // A `!` command raises no prompt.submit: its row is the only sign, and a command a plugin runs has the origin `plugin`.
  on("session.append", { door: "command", origin: { kind: "unclassified" } }, async ($, e, next) => {
    await markHere($);
    return next(e);
  });

  on("classic.Interrupt", { source: "user" }, async ($, e, next) => {
    await markHere($);
    return next(e);
  });

  on("classic.PostToolUse", { tool_name: ["AskUserQuestion", "ExitPlanMode"] }, async ($, e, next) => {
    await markHere($);
    return next(e);
  });

  on("command.run", { command: "cogload" }, async ($) => {
    const r = await run($, ["today", "--json"]);
    if (r === "not found") return { text: MISSING };
    let day: unknown = null;
    try {
      if (r !== "timeout" && r.exitCode === 0) day = JSON.parse(r.stdout);
    } catch {}
    if (typeof day !== "object" || day === null) return { text: NO_READING };
    const live = (day as Day).live;
    const score = live?.score;
    if (score && !Array.isArray(score.capped)) return { text: OLDER };
    const hour = live && score ? hourLine(live, score) : "Nothing scored this hour.";
    const now = await $.clock.now();
    const lines = [hour, await weekLine($, now), hours === null ? null : await offHoursLine($, now)];
    return { text: lines.filter((l) => l !== null).join("\n") };
  });

  on("config.set", async ($, e, next) => {
    const result = await next(e);
    const field = e.key.startsWith("cognitive-load.") ? e.key.slice("cognitive-load.".length) : null;
    const now = field === "activeFrom" || field === "activeUntil" ? lackOf({ ...options, [field]: e.value }) : null;
    if (now !== null) await toast($, now);
    return result;
  });

  on("prompt.submit", async ($, e, next) => {
    if (!HELD.includes(e.origin.kind)) return next(e);
    if (e.origin.kind === "composer") await warnIfOffHours($, hours);
    // Not awaited: a slow or stuck store write never holds up the prompt.
    countOffHours($, hours, e.origin.kind === "bridge").catch(() => {});
    const now = await $.clock.now();
    await markHere($);
    const until = await restUntil($, now);
    const pass = async (prompt: typeof e) => {
      const result = await next(prompt);
      if (e.origin.kind === "composer" && result.drop === undefined) await markPrompt($);
      return result;
    };
    if (until === null) {
      await update($, held, () => []);
      await update($, queued, () => false);
      return pass(e);
    }
    const lines = e.text.trimEnd().split("\n");
    const first = SKIP.exec(lines[0] ?? "");
    const last = lines.length > 1 ? SKIP.exec(lines.at(-1) ?? "") : null;
    const skip = first ?? last;
    const reason = skip?.[1]?.trim() ?? "";
    const skips = await skipsThisWeek($, now);
    const isEmpty = skip !== null && skips.length >= SKIPS_PER_WEEK;
    if (skip !== null) await update($, queued, () => false);
    if (!isEmpty && reason.split(/\s+/).length >= 3) {
      await $.store.delete("restUntil");
      void logRest($, "lift", now);
      await append($, "overrides", (list: Override[]) => list.filter((o) => o.at >= weekStart(now)), { at: now, reason });
      const text = lines
        .slice(first ? 1 : 0, last ? -1 : undefined)
        .join("\n")
        .trim();
      const back = joinHeld(await read($, held));
      await update($, held, () => []);
      if (text !== "") return pass({ ...e, text });
      // The submit empties the box after this hook returns, so the fill waits for it.
      if (back !== "") $.clock.after(0, () => void $.prompt.fill({ text: back, mode: "replace" }));
      return pass({ ...e, context: [...(e.context ?? []), LIFTED] });
    }
    if (e.origin.kind === "bridge") return next({ ...e, context: [...(e.context ?? []), past(until)] });
    if (isEmpty) return { drop: `${EMPTY} ${Math.ceil((until - now) / 60_000)} min left. Your prompt is back in the box.` };
    if (skip !== null) return { drop: `${SHORT} Your prompt is back in the box.` };
    await update($, held, (list) => [...list, e.text]);
    const isQueued = (e.attachments ?? []).length === 0;
    await update($, queued, () => isQueued);
    await update($, refusalShown, () => false);
    const phrase = await $.store.get("phrase");
    const n = typeof phrase === "number" ? phrase : 0;
    await $.store.set("phrase", (n + 1) % PHRASES.length);
    const body = `${PHRASES[n % PHRASES.length]} ${Math.ceil((until - now) / 60_000)} min left`;
    if (!isQueued) return { drop: `${body}. ${BACK}` };
    return { drop: `Queued for ${clockTime(until)}. ${body}. ${QUEUED}` };
  });

  on("ui.render", { component: "AbovePrompt" }, async ($, e, next) => {
    const beneath = await next(e);
    const s = await read($, status);
    if (e.props.hasSurvey || s === null || s.index === null || s.level === null) return beneath;
    const now = await $.clock.now();
    const until = await restUntil($, now);
    const over = overOf(s, now);
    const isAhead = until === null && s.restAt !== null && Date.parse(s.restAt) > Date.parse(s.asOf) && !(await isSpent($, s));
    const off = offSince(hours, now);
    const slots = {
      alert: until === null && over !== null ? `${over.active} sessions` : null,
      next:
        until !== null
          ? `rest until ${clockTime(until)} (${Math.ceil((until - now) / 60_000)} min)`
          : off !== null
            ? isWeekendOff(hours, now)
              ? "weekend"
              : `off hours since ${clockTime(off)}`
            : isAhead && s.restAt !== null
              ? `rest at ${clockTime(Date.parse(s.restAt))}`
              : null,
      day: s.activeMin > 0 ? `active for ${formatMinutes(s.activeMin)}` : null,
    };
    const level = `● ${s.level}`;
    const shown = () => [slots.alert, slots.next, slots.day].filter((p): p is string => p !== null);
    // The dot counts as two columns: some terminals draw it wide.
    const width = () => level.length + 1 + shown().reduce((n, p) => n + 3 + p.length, 0);
    for (const slot of ["day", "alert", "next"] as const) if (width() > e.props.bodyColumns) slots[slot] = null;
    const parts = shown();
    const { Box, Text } = $.ui.resolve(e);
    const head = Text({ color: COLOR[s.level], children: level });
    const own = parts.length === 0 ? head : Box({ children: [head, Text({ dimColor: true, children: parts.map((p) => ` · ${p}`).join("") })] });
    return Box({ flexDirection: "column", children: [own, beneath] });
  });
};
