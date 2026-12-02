import { describe, expect, test } from "bun:test";
import { reportDays } from "../helpers/days.ts";
import { prompt, transcript } from "../helpers/transcript.ts";

const A = "a1";
describe("a window that includes today is a snapshot", () => {
  const t = transcript([prompt("2026-09-14T13:00:00.000Z", A)]);
  test("today's day carries asOf; earlier days and closed windows do not", async () => {
    const days = await reportDays([t], { to: "2026-09-14", days: 2, now: new Date("2026-09-14T14:32:00.000Z") });
    expect(days.map((d) => d.asOf)).toEqual([undefined, "2026-09-14T14:32:00.000Z"]);
    const closed = await reportDays([t], { to: "2026-09-14", days: 2, now: new Date("2026-09-20T09:00:00.000Z") });
    expect(closed.every((d) => d.asOf === undefined)).toBe(true);
    const noClock = await reportDays([t], { to: "2026-09-14", days: 2 });
    expect(noClock.every((d) => d.asOf === undefined)).toBe(true);
  });

  test("events after the snapshot time are not counted", async () => {
    const both = transcript([prompt("2026-09-14T13:00:00.000Z", A), prompt("2026-09-14T14:40:00.000Z", A)]);
    const snapshot = (await reportDays([both], { to: "2026-09-14", days: 1, now: new Date("2026-09-14T14:32:00.000Z") }))[0]!;
    expect(snapshot.totals.prompts).toBe(1);
    expect(snapshot.asOf).toBe("2026-09-14T14:32:00.000Z");
    const full = (await reportDays([both], { to: "2026-09-14", days: 1 }))[0]!;
    expect(full.totals.prompts).toBe(2);
  });
});
