import { join } from "node:path";
import { report, type Timing } from "../../src/lib/report/index.ts";
import { renderStatus, statusOf, streakFrom } from "../../src/lib/status/index.ts";
import type { Day } from "../../src/lib/types.ts";
import { reportDays } from "../helpers/days.ts";
import { assistant, prompt, transcript } from "../helpers/transcript.ts";

const BUSY_WEEK = join(import.meta.dir, "../fixtures/busy-week/projects");
const S = ["aaaaaaaa-1111-4111-8111-111111111111", "bbbbbbbb-2222-4222-8222-222222222222"];

// Each minute from `from` on, at the same second.
const minutes = (from: string, n: number) => Array.from({ length: n }, (_, i) => new Date(Date.parse(from) + i * 60_000).toISOString());

// The moments plugin/tests/register.test.ts reads `cogload status` at.
export const BUSY_WEEK_AT = [
  "2026-09-14T09:04:30.000Z",
  "2026-09-14T09:19:30.000Z",
  "2026-09-14T09:20:00.000Z",
  ...minutes("2026-09-14T09:20:30.000Z", 2),
  "2026-09-14T09:26:30.000Z",
  "2026-09-14T09:36:30.000Z",
  "2026-09-14T09:39:00.000Z",
  "2026-09-14T09:39:30.000Z",
  "2026-09-14T09:40:00.000Z",
  ...minutes("2026-09-14T09:40:30.000Z", 52),
  "2026-09-14T10:30:45.000Z",
  "2026-09-14T12:02:30.000Z",
  ...minutes("2026-09-14T12:38:30.000Z", 52),
  "2026-09-14T15:20:30.000Z",
  ...minutes("2026-09-14T15:22:30.000Z", 6),
  "2026-09-15T10:19:30.000Z",
  "2026-09-15T10:40:30.000Z",
  "2026-09-16T10:00:30.000Z",
  ...minutes("2026-09-18T15:00:30.000Z", 8),
  ...minutes("2026-09-18T15:10:30.000Z", 21),
  "2026-09-18T15:37:30.000Z",
  "2026-09-18T15:39:30.000Z",
];
export const TWO_STREAKS_AT = minutes("2026-09-21T09:40:30.000Z", 61);

const statusLine = (day: Day | undefined, now: Date) => renderStatus(statusOf(day!, now));

export async function busyWeek(at: string): Promise<string> {
  const now = new Date(at);
  const [day] = await report({ projects: BUSY_WEEK, to: at.slice(0, 10), days: 1, now, streakFrom: streakFrom(now) }, {} as Timing);
  return statusLine(day, now);
}

// 78 minutes of work in two sessions, then a 25-minute break.
export async function afterABreak(): Promise<string> {
  const run = Array.from({ length: 26 }, (_, i) => {
    const sid = S[i % 2]!;
    return [prompt(new Date(Date.UTC(2026, 9, 3, 9, i * 3)).toISOString(), sid), assistant(new Date(Date.UTC(2026, 9, 3, 9, i * 3, 40)).toISOString(), sid)];
  }).flat();
  const now = new Date("2026-10-03T10:40:00.000Z");
  const [day] = await reportDays([transcript(run)], { to: "2026-10-03", days: 1, now, streakFrom: streakFrom(now) });
  return statusLine(day, now);
}

// One session prompting every five minutes, 09:00 to 09:45 and again from 10:00 to 11:00.
export async function twoStreaks(at: string): Promise<string> {
  const times = [...minutes("2026-09-21T09:00:00.000Z", 46), ...minutes("2026-09-21T10:00:00.000Z", 61)].filter((t) => new Date(t).getUTCMinutes() % 5 === 0);
  const lines = times.flatMap((t) => [prompt(t, S[0]!), assistant(new Date(Date.parse(t) + 40_000).toISOString(), S[0]!)]);
  const now = new Date(at);
  const [day] = await reportDays([transcript(lines)], { to: "2026-09-21", days: 1, now, streakFrom: streakFrom(now) });
  return statusLine(day, now);
}

// What `cogload status` prints for each line plugin/tests/status-recording.ts keeps.
export async function recordings(): Promise<{ AFTER_A_BREAK: string; BUSY_WEEK: Record<string, string>; TWO_STREAKS: Record<string, string> }> {
  const BUSY_WEEK: Record<string, string> = {};
  for (const at of BUSY_WEEK_AT) BUSY_WEEK[at] = await busyWeek(at);
  const TWO_STREAKS: Record<string, string> = {};
  for (const at of TWO_STREAKS_AT) TWO_STREAKS[at] = await twoStreaks(at);
  return { AFTER_A_BREAK: await afterABreak(), BUSY_WEEK, TWO_STREAKS };
}
