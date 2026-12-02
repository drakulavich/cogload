import { beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { overOf } from "../../src/lib/metrics/index.ts";
import { report } from "../../src/lib/report/index.ts";
import { reportDays } from "../helpers/days.ts";
import { assistantText, interrupt, nextRequestId, prompt, teammate, transcript } from "../helpers/transcript.ts";
import type { Day } from "../../src/lib/types.ts";

const projects = join(import.meta.dir, "../fixtures/busy-week/projects");

describe("the busy week's scores", () => {
  let days: Day[];
  beforeAll(async () => {
    days = await report({ projects, to: "2026-09-20", days: 7 });
  });
  const hour = (date: string, h: number) => days.find((d) => d.date === date)!.buckets[h]!.score;

  test.each([
    // One session, 6 prompts, a 50-minute streak: pace 15*(6/20) = 4.5, reading 10*(600/80000), streak capped.
    ["2026-09-14", 9, 15, "Calm", { parallel: 0, pace: 4.5, supervision: 0, reading: 0.1, streak: 10, late: 0 }, ["streak"], "streak"],
    ["2026-09-14", 11, 15, "Calm", { parallel: 0, pace: 5.3, supervision: 0, reading: 0.1, streak: 10, late: 0 }, ["streak"], "streak"],
    // Five sessions: 55 prompts, 25 decisions and 54 switches, 55k output tokens.
    [
      "2026-09-14",
      12,
      87,
      "Fried",
      { parallel: 25, pace: 15, supervision: 30, reading: 6.9, streak: 10, late: 0 },
      ["supervision", "parallel", "pace", "streak"],
      "supervision",
    ],
    // The same calm hour at 23:00 adds the late part.
    ["2026-09-14", 23, 25, "Calm", { parallel: 0, pace: 4.5, supervision: 0, reading: 0.1, streak: 10, late: 10 }, ["streak", "late"], "streak"],
    // Two sessions, 12 prompts and 11 switches.
    ["2026-09-15", 14, 33, "Warming", { parallel: 6.3, pace: 9, supervision: 7.3, reading: 0.2, streak: 10, late: 0 }, ["streak"], "streak"],
    // Five sessions, 30 prompts, 11 decisions, 29 switches, a 29-minute streak.
    [
      "2026-09-18",
      15,
      81,
      "Heating",
      { parallel: 25, pace: 15, supervision: 30, reading: 3.8, streak: 7.3, late: 0 },
      ["supervision", "parallel", "pace"],
      "supervision",
    ],
  ] as const)("%s %i:00 scores %i, %s", (date, h, index, level, parts, capped, top) => {
    expect(hour(date, h)).toEqual({ index, level, parts, capped: [...capped], top });
  });

  test("an hour with no session has no score", () => {
    expect(hour("2026-09-14", 8)).toBeNull();
    expect(days.flatMap((d) => d.buckets).filter((b) => b.score !== null)).toHaveLength(22);
  });
});

const sid = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const at = (hhmm: string) => `2026-09-14T${hhmm}:00.000Z`;
const times = (n: number, line: () => string) => Array.from({ length: n }, line);
const W = { to: "2026-09-14", days: 1 };

// 23:00 with a 40-minute streak (a prompt every ten minutes since 22:20) and the late part: 10 + 10 points
// before the hour's own prompts. `others` sessions each add one reply of no tokens, so they count as
// sessions without prompts or switches of their own.
const lateHour = async ({
  prompts,
  others = 0,
  interrupts = 0,
  reports = 0,
  tokens = 0,
}: {
  prompts: number;
  others?: number;
  interrupts?: number;
  reports?: number;
  tokens?: number;
}) => {
  const s = sid(1);
  const lines = [
    ...["22:20", "22:30", "22:40", "22:50"].map((t) => prompt(at(t), s)),
    ...times(prompts, () => prompt(at("23:00"), s)),
    ...times(interrupts, () => interrupt(at("23:00"), s)),
    ...times(reports, () => teammate(at("23:00"), s)),
    ...(tokens > 0 ? [assistantText(at("23:00"), s, tokens, nextRequestId())] : []),
  ];
  const rest = Array.from({ length: others }, (_, i) => transcript([assistantText(at("23:00"), sid(i + 2), 0, nextRequestId())], `p/${i + 2}.jsonl`));
  return (await reportDays([transcript(lines, "p/1.jsonl"), ...rest], W))[0]!.buckets[23]!.score!;
};

describe("the level bands, at their edges", () => {
  test.each([
    // 20 + 15*(12/20) = 29, and 13 prompts make 29.75
    [{ prompts: 12 }, 29, "Calm"],
    [{ prompts: 13 }, 30, "Warming"],
    // four more sessions add 25: 45 + 15*(19/20) = 59.25, and 20 prompts cap pace at 60
    [{ prompts: 19, others: 4 }, 59, "Warming"],
    [{ prompts: 20, others: 4 }, 60, "Heating"],
    // 60 + 30*(3*12/45) = 84, and one report more makes 84.67
    [{ prompts: 20, others: 4, interrupts: 12 }, 84, "Heating"],
    [{ prompts: 20, others: 4, interrupts: 12, reports: 1 }, 85, "Fried"],
    // every part at its weight: 25 + 15 + 30 + 10 + 10 + 10
    [{ prompts: 20, others: 4, interrupts: 15, tokens: 80_000 }, 100, "Fried"],
  ] as const)("%o scores %i, %s", async (hour, index, level) => {
    const s = await lateHour(hour);
    expect([s.index, s.level]).toEqual([index, level]);
  });
});

test("a decision weighs three reports in supervision", async () => {
  const s = sid(1);
  // 2 interrupts and 3 reports: 30*(3*2 + 3)/45 = 6, and the prompt's pace 15*(1/20) = 0.75.
  const lines = [prompt(at("13:00"), s), interrupt(at("13:00"), s), interrupt(at("13:00"), s), ...times(3, () => teammate(at("13:00"), s))];
  const score = (await reportDays([transcript(lines)], W))[0]!.buckets[13]!.score;
  expect(score).toMatchObject({ index: 7, parts: { pace: 0.8, supervision: 6 }, capped: [], top: "supervision" });
});

// 13:00, one prompt in session 1, `sessions` sessions in all (the others one reply of no tokens each),
// `tokens` output tokens and a streak from `streakFrom` (a prompt every ten minutes before 13:00).
const noonHour = async ({ sessions = 1, tokens = 0, streakFrom = [] as readonly string[] }) => {
  const s = sid(1);
  const lines = [...streakFrom.map((t) => prompt(at(t), s)), prompt(at("13:00"), s)];
  if (tokens > 0) lines.push(assistantText(at("13:00"), s, tokens, nextRequestId()));
  const others = Array.from({ length: sessions - 1 }, (_, i) => transcript([assistantText(at("13:00"), sid(i + 2), 0, nextRequestId())], `p/${i + 2}.jsonl`));
  return (await reportDays([transcript(lines, "p/1.jsonl"), ...others], W))[0]!.buckets[13]!.score!;
};

describe("each part below, at and above its norm", () => {
  test.each([
    // reading 10*(tokens/80000): 79 999 shows as 10.0 but is under the cap
    ["reading", { tokens: 79_999 }, 10, false],
    ["reading", { tokens: 80_000 }, 10, true],
    ["reading", { tokens: 200_000 }, 10, true],
    // parallel 25*((sessions-1)/4)
    ["parallel", { sessions: 4 }, 18.8, false],
    ["parallel", { sessions: 5 }, 25, true],
    ["parallel", { sessions: 9 }, 25, true],
    // streak 10*(min/40), the streak running since the first prompt
    ["streak", { streakFrom: ["12:59"] }, 0.3, false],
    ["streak", { streakFrom: ["12:30", "12:40", "12:50"] }, 7.5, false],
    ["streak", { streakFrom: ["12:20", "12:30", "12:40", "12:50"] }, 10, true],
    ["streak", { streakFrom: ["12:00", "12:10", "12:20", "12:30", "12:40", "12:50"] }, 10, true],
  ] as const)("%s with %o shows %d, capped: %p", async (part, hour, points, isCapped) => {
    const score = await noonHour(hour);
    expect([score.parts[part], score.capped.includes(part)]).toEqual([points, isCapped]);
  });
});

test("two parts equally close to their weight: top is the heavier", async () => {
  // Three sessions (parallel 2/4) and a 20-minute streak (20/40): both halfway, and parallel weighs more.
  const score = await noonHour({ sessions: 3, streakFrom: ["12:40", "12:50"] });
  expect(score).toMatchObject({ index: 18, capped: [], top: "parallel" });
});

test("the index rounds the unrounded sum, not the parts as shown", async () => {
  const s = sid(1);
  // pace 0.75 and reading 10*(5333/80000) = 0.67 sum to 1.42, index 1; the parts shown, 0.8 and 0.7, would make 2.
  const lines = [prompt(at("13:00"), s), assistantText(at("13:00"), s, 5333, nextRequestId())];
  const score = (await reportDays([transcript(lines)], W))[0]!.buckets[13]!.score;
  expect(score).toMatchObject({ index: 1, parts: { pace: 0.8, reading: 0.7 } });
});

test("an exact half-point sum rounds up", async () => {
  const s = sid(1);
  // Two prompts at once: pace 15*(2/20) = 1.5, index 2.
  const score = (await reportDays([transcript([prompt(at("13:00"), s), prompt(at("13:00"), s)])], W))[0]!.buckets[13]!.score;
  expect(score).toMatchObject({ index: 2, parts: { pace: 1.5 } });
});

test("top compares the fractions before they are rounded", async () => {
  // One reply of 4 output tokens and nothing else: reading is 4/80000 of its weight and shows as 0, yet is the top part.
  const score = (await reportDays([transcript([assistantText(at("13:00"), sid(1), 4, nextRequestId())])], W))[0]!.buckets[13]!.score;
  expect(score).toMatchObject({ index: 0, level: "Calm", parts: { reading: 0 }, top: "reading" });
});

test("top is the part closest to its weight, not the one with the most points", async () => {
  const s = sid(1);
  // Three sessions, 12 prompts and a 10-minute streak (a prompt at 12:50): parallel 2/4 is 12.5 points,
  // pace 12/20 is 9 and streak 10/40 is 2.5, so pace is closest to its weight though parallel has more points.
  const lines = [prompt(at("12:50"), s), ...times(12, () => prompt(at("13:00"), s))];
  const others = [2, 3].map((n) => transcript([assistantText(at("13:00"), sid(n), 0, nextRequestId())], `p/${n}.jsonl`));
  const score = (await reportDays([transcript(lines, "p/1.jsonl"), ...others], W))[0]!.buckets[13]!.score;
  expect(score).toMatchObject({ index: 24, capped: [], top: "pace" });
});

test("parts of one weight are capped in the order of the weights", async () => {
  const s = sid(1);
  // 23:00 with 80 000 output tokens and a 40-minute streak: reading, streak and late weigh 10 each.
  const lines = [...["22:20", "22:30", "22:40", "22:50", "23:00"].map((t) => prompt(at(t), s)), assistantText(at("23:00"), s, 80_000, nextRequestId())];
  const score = (await reportDays([transcript(lines)], W))[0]!.buckets[23]!.score;
  expect(score).toMatchObject({ index: 31, capped: ["reading", "streak", "late"] });
});

describe("overOf", () => {
  test("names the parts at their cap, late aside, with their raw value over the norm", async () => {
    const days = await report({ projects: join(import.meta.dir, "../fixtures/busy-week/projects"), to: "2026-09-20", days: 7 });
    const hours = days.flatMap((d) => d.buckets.filter((b) => b.score !== null));
    for (const b of hours) expect(Object.keys(overOf(b)).sort()).toEqual(b.score!.capped.filter((p) => p !== "late").sort());
    // Monday 12:00: 5 sessions, 55 prompts, 25 decisions and 54 switches, a 235-minute streak.
    expect(overOf(days[0]!.buckets[12]!)).toEqual({ parallel: 1, pace: 2.75, supervision: 129 / 45, streak: 235 / 40 });
  });
});
