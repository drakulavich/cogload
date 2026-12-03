import { describe, expect, test } from "bun:test";
import { trendOf } from "../../src/lib/metrics/index.ts";
import { reportDays } from "../helpers/days.ts";

const line = (event: string, at: string) => JSON.stringify({ at, event });
// Recorded since 1 September, so every week of the window counts.
const EARLIEST = line("start", "2026-09-01T00:00:00.000Z");

const restsOf = async (lines: string[], days = 7) => {
  const t = trendOf(await reportDays([], { to: "2026-09-20", days }), `${lines.join("\n")}\n`);
  return t.weeks.map((w) => w.rests);
};
const one = (lines: string[]) => restsOf([EARLIEST, ...lines]);

describe("the rests log, folded into trend weeks", () => {
  test("a lift 9:59 after a start skips the rest; one at 10:00 does not", async () => {
    expect(await one([line("start", "2026-09-15T10:00:00.000Z"), line("lift", "2026-09-15T10:09:59.000Z")])).toEqual([{ taken: 0, skipped: 1 }]);
    expect(await one([line("start", "2026-09-15T10:00:00.000Z"), line("lift", "2026-09-15T10:10:00.000Z")])).toEqual([{ taken: 1, skipped: 0 }]);
  });

  test("a start 9:59 after another joins its rest; one at 10:00 starts a new one", async () => {
    expect(await one([line("start", "2026-09-15T10:00:00.000Z"), line("start", "2026-09-15T10:09:59.000Z")])).toEqual([{ taken: 1, skipped: 0 }]);
    expect(await one([line("start", "2026-09-15T10:00:00.000Z"), line("start", "2026-09-15T10:10:00.000Z")])).toEqual([{ taken: 2, skipped: 0 }]);
  });

  test("a lift is measured from the rest's latest start", async () => {
    expect(await one([line("start", "2026-09-15T10:00:00.000Z"), line("start", "2026-09-15T10:09:00.000Z"), line("lift", "2026-09-15T10:11:00.000Z")])).toEqual(
      [{ taken: 0, skipped: 1 }],
    );
  });

  test("two lifts of one rest skip it once", async () => {
    expect(await one([line("start", "2026-09-15T10:00:00.000Z"), line("lift", "2026-09-15T10:01:00.000Z"), line("lift", "2026-09-15T10:02:00.000Z")])).toEqual([
      { taken: 0, skipped: 1 },
    ]);
  });

  test("a rest lifted after midnight counts in its start's week", async () => {
    expect(await restsOf([EARLIEST, line("start", "2026-09-13T23:59:00.000Z"), line("lift", "2026-09-14T00:01:00.000Z")], 14)).toEqual([
      { taken: 0, skipped: 1 },
      { taken: 0, skipped: 0 },
    ]);
  });

  test("a torn line and an unknown event are skipped", async () => {
    expect(await one([line("start", "2026-09-15T10:00:00.000Z"), line("pause", "2026-09-16T11:00:00.000Z"), '{"at":"2026-09-17T12:00:00.000Z","ev'])).toEqual([
      { taken: 1, skipped: 0 },
    ]);
  });

  test("an impossible instant is skipped, so the earliest line is the first valid one", async () => {
    expect(await restsOf([line("start", "2026-02-30T10:00:00Z"), line("start", "2026-09-14T10:00:00.000Z")])).toEqual([null]);
  });

  test("no log, no weeks recorded", async () => {
    expect(trendOf(await reportDays([], { to: "2026-09-20", days: 7 }), null).weeks.map((w) => w.rests)).toEqual([null]);
  });
});
