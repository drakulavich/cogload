import { beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { CLI, cogloadDays } from "../helpers/cli.ts";
import { assistantText, interrupt, nextRequestId, prompt, teammate, transcript } from "../helpers/transcript.ts";
import type { Day } from "../../src/lib/types.ts";

const projects = join(import.meta.dir, "../fixtures/busy-week/projects");

describe("the busy week's scores, as cogload --json prints them", () => {
  let days: Day[];
  beforeAll(async () => {
    const p = Bun.spawn(["bun", CLI, "--projects", projects, "--to", "2026-09-20", "--days", "7", "--json", "--no-cache"], {
      env: { ...process.env, TZ: "UTC", NO_COLOR: "1" },
      stdout: "pipe",
    });
    days = JSON.parse(await new Response(p.stdout).text());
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
const lateHour = async ({ prompts, others = 0, interrupts = 0, reports = 0 }: { prompts: number; others?: number; interrupts?: number; reports?: number }) => {
  const s = sid(1);
  const lines = [
    ...["22:20", "22:30", "22:40", "22:50"].map((t) => prompt(at(t), s)),
    ...times(prompts, () => prompt(at("23:00"), s)),
    ...times(interrupts, () => interrupt(at("23:00"), s)),
    ...times(reports, () => teammate(at("23:00"), s)),
  ];
  const rest = Array.from({ length: others }, (_, i) => transcript([assistantText(at("23:00"), sid(i + 2), 0, nextRequestId())], `p/${i + 2}.jsonl`));
  return (await cogloadDays([transcript(lines, "p/1.jsonl"), ...rest], W))[0]!.buckets[23]!.score!;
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
  ] as const)("%o scores %i, %s", async (hour, index, level) => {
    const s = await lateHour(hour);
    expect([s.index, s.level]).toEqual([index, level]);
  });
});

test("a decision weighs three reports in supervision", async () => {
  const s = sid(1);
  // 2 interrupts and 3 reports: 30*(3*2 + 3)/45 = 6, and the prompt's pace 15*(1/20) = 0.75.
  const lines = [prompt(at("13:00"), s), interrupt(at("13:00"), s), interrupt(at("13:00"), s), ...times(3, () => teammate(at("13:00"), s))];
  const score = (await cogloadDays([transcript(lines)], W))[0]!.buckets[13]!.score;
  expect(score).toMatchObject({ index: 7, parts: { pace: 0.8, supervision: 6 }, capped: [], top: "supervision" });
});

test("a part just under its norm is not capped", async () => {
  const s = sid(1);
  // 79 999 output tokens: reading 10*(79999/80000) shows as 10.0 and is still under the cap.
  const lines = [prompt(at("13:00"), s), assistantText(at("13:00"), s, 79_999, nextRequestId())];
  const score = (await cogloadDays([transcript(lines)], W))[0]!.buckets[13]!.score;
  expect(score).toMatchObject({ index: 11, parts: { reading: 10 }, capped: [], top: "reading" });
});

test("the index rounds the unrounded sum, not the parts as shown", async () => {
  const s = sid(1);
  // pace 0.75 and reading 10*(5333/80000) = 0.67 sum to 1.42, index 1; the parts shown, 0.8 and 0.7, would make 2.
  const lines = [prompt(at("13:00"), s), assistantText(at("13:00"), s, 5333, nextRequestId())];
  const score = (await cogloadDays([transcript(lines)], W))[0]!.buckets[13]!.score;
  expect(score).toMatchObject({ index: 1, parts: { pace: 0.8, reading: 0.7 } });
});

test("an exact half-point sum rounds up", async () => {
  const s = sid(1);
  // Two prompts at once: pace 15*(2/20) = 1.5, index 2.
  const score = (await cogloadDays([transcript([prompt(at("13:00"), s), prompt(at("13:00"), s)])], W))[0]!.buckets[13]!.score;
  expect(score).toMatchObject({ index: 2, parts: { pace: 1.5 } });
});

test("top compares the fractions before they are rounded", async () => {
  // One reply of 4 output tokens and nothing else: reading is 4/80000 of its weight and shows as 0, yet is the top part.
  const score = (await cogloadDays([transcript([assistantText(at("13:00"), sid(1), 4, nextRequestId())])], W))[0]!.buckets[13]!.score;
  expect(score).toMatchObject({ index: 0, parts: { reading: 0 }, top: "reading" });
});
