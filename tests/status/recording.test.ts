import { expect, test } from "bun:test";
import { AFTER_A_BREAK } from "../../plugin/tests/status-recording.ts";
import { renderStatus, statusOf, streakFrom } from "../../src/lib/status/index.ts";
import { reportDays } from "../helpers/days.ts";
import { assistant, prompt, transcript } from "../helpers/transcript.ts";

const S = ["aaaaaaaa-1111-4111-8111-111111111111", "bbbbbbbb-2222-4222-8222-222222222222"];

test("the plugin's recorded status line is what cogload prints for 78 minutes of work and a 25-minute break", async () => {
  const run = Array.from({ length: 26 }, (_, i) => {
    const sid = S[i % 2]!;
    return [prompt(new Date(Date.UTC(2026, 9, 3, 9, i * 3)).toISOString(), sid), assistant(new Date(Date.UTC(2026, 9, 3, 9, i * 3, 40)).toISOString(), sid)];
  }).flat();
  const now = new Date("2026-10-03T10:40:00.000Z");
  const [day] = await reportDays([transcript(run)], { to: "2026-10-03", days: 1, now, streakFrom: streakFrom(now) });
  const line = renderStatus(statusOf(day!, now));
  expect(JSON.parse(line)).toMatchObject({ activeMin: 80, streakMin: 0, restAt: null });
  expect(line).toBe(AFTER_A_BREAK);
});
