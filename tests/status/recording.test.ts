import { expect, test } from "bun:test";
import { AFTER_A_BREAK, BUSY_WEEK, TWO_STREAKS } from "../../plugin/tests/status-recording.ts";
import { recordings } from "./recordings.ts";

test("the plugin's recorded status lines are what cogload prints today", async () => {
  const now = await recordings();
  expect(JSON.parse(now.AFTER_A_BREAK)).toMatchObject({ activeMin: 80, streakMin: 0, restAt: null });
  expect(now.AFTER_A_BREAK).toBe(AFTER_A_BREAK);
  expect(now.BUSY_WEEK).toEqual(BUSY_WEEK);
  expect(now.TWO_STREAKS).toEqual(TWO_STREAKS);
});
