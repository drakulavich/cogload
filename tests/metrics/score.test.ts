import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { overOf } from "../../src/lib/metrics/index.ts";
import { report } from "../../src/lib/report/index.ts";

describe("overOf", () => {
  test("names the parts at their cap, late aside, with their raw value over the norm", async () => {
    const days = await report({ projects: join(import.meta.dir, "../fixtures/busy-week/projects"), to: "2026-09-20", days: 7 });
    const hours = days.flatMap((d) => d.buckets.filter((b) => b.score !== null));
    for (const b of hours) expect(Object.keys(overOf(b)).sort()).toEqual(b.score!.capped.filter((p) => p !== "late").sort());
    // Monday 12:00: 5 sessions, 55 prompts, 25 decisions and 54 switches, a 235-minute streak.
    expect(overOf(days[0]!.buckets[12]!)).toEqual({ parallel: 1, pace: 2.75, supervision: 129 / 45, streak: 235 / 40 });
  });
});
