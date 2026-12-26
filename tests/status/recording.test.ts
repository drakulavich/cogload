import { describe, expect, test } from "bun:test";
import { AFTER_A_BREAK, BUSY_WEEK, TWO_STREAKS } from "../../plugin/tests/status-recording.ts";
import { afterABreak, BUSY_WEEK_AT, busyWeek, TWO_STREAKS_AT, twoStreaks } from "./recordings.ts";

// One test per moment: together they run report() 219 times, which passed the 5 s limit of a single test on a busy machine.
describe("the plugin's recorded status lines are what cogload prints today", () => {
  test("after a break", async () => {
    const line = await afterABreak();
    expect(JSON.parse(line)).toMatchObject({ activeMin: 80, streakMin: 0, restAt: null });
    expect(line).toBe(AFTER_A_BREAK);
  });

  test("the recording holds these moments and no others", () => {
    expect(Object.keys(BUSY_WEEK)).toEqual(BUSY_WEEK_AT);
    expect(Object.keys(TWO_STREAKS)).toEqual(TWO_STREAKS_AT);
  });

  test.each(BUSY_WEEK_AT)("busy week at %s", async (at) => {
    expect(await busyWeek(at)).toBe(BUSY_WEEK[at]!);
  });

  test.each(TWO_STREAKS_AT)("two streaks at %s", async (at) => {
    expect(await twoStreaks(at)).toBe(TWO_STREAKS[at]!);
  });
});
