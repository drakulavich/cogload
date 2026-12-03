import { describe, expect, test } from "bun:test";
import { renderStatus, statusOf, streakFrom } from "../../src/lib/status/index.ts";
import { reportDays } from "../helpers/days.ts";
import { assistant, interrupt, prompt, question, toolResult, transcript } from "../helpers/transcript.ts";

type File = ReturnType<typeof transcript>;

// The status `cogload status` prints: report() over the files with the command's window, then statusOf.
async function statusAt(files: File[], iso: string) {
  const now = new Date(iso);
  const [day] = await reportDays(files, { to: iso.slice(0, 10), days: 1, now, streakFrom: streakFrom(now) });
  return { day: day!, s: statusOf(day!, now) };
}

const S = ["aaaaaaaa-1111-4111-8111-111111111111", "bbbbbbbb-2222-4222-8222-222222222222", "cccccccc-3333-4333-8333-333333333333"];
// Two active hours on 14 Sept (UTC, and TZ=UTC in tests). 13:00 is the busy one:
// twelve prompts round-robin across three sessions. 14:00 is a single quiet
// exchange, so the current hour's numbers differ from the day's peak.
const busy = Array.from({ length: 12 }, (_, i) => {
  const mm = String(i * 4).padStart(2, "0");
  const sid = S[i % 3]!;
  return [prompt(`2026-09-14T13:${mm}:00.000Z`, sid), assistant(`2026-09-14T13:${mm}:30.000Z`, sid)];
}).flat();
const t = transcript([...busy, prompt("2026-09-14T14:10:00.000Z", S[0]!), assistant("2026-09-14T14:12:00.000Z", S[0]!)]);

describe("status: today's load in fifteen fields", () => {
  test("the last sixty minutes, and the day's peak and active time", async () => {
    const { day, s } = await statusAt([t], "2026-09-14T14:25:00.000Z");
    expect(s).toEqual({
      schema: 1,
      asOf: "2026-09-14T14:25:00.000Z",
      date: "2026-09-14",
      hour: 14,
      index: 5,
      level: "Calm",
      peak: 39,
      activeMin: 50,
      streakMin: 0,
      restAt: null,
      restMin: 10,
      sessions: 3,
      activeSessions: 1,
      singleActionSessions: 0,
      decisions: 0,
    });
    // The window (13:25, 14:25] holds the tail of the busy hour and the quiet
    // exchange, a quarter of it after a 15-minute break: below the busy hour's 39,
    // above the quiet hour's own bucket. 15 minutes after the 14:10 prompt the
    // streak is over, while the busy hour's bucket still holds its run.
    const [busiest, current] = [day.buckets[13]!, day.buckets[14]!];
    expect([busiest.score!.index, busiest.streakMin, current.score!.index, current.streakMin, day.mean]).toEqual([39, 44, 1, 0, 20]);
  });
  test("an hour with no activity yet is null for index and level, the day's numbers stay", async () => {
    const { s } = await statusAt([t], "2026-09-14T16:05:00.000Z");
    expect([s.hour, s.index, s.level, s.streakMin, s.peak, s.activeMin]).toEqual([16, null, null, 0, 39, 50]);
  });
  test("a day with no activity is all null and zero, and still has its date and time", async () => {
    const { s } = await statusAt([], "2026-09-14T09:15:00.000Z");
    expect(s).toEqual({
      schema: 1,
      asOf: "2026-09-14T09:15:00.000Z",
      date: "2026-09-14",
      hour: 9,
      index: null,
      level: null,
      peak: null,
      activeMin: 0,
      streakMin: 0,
      restAt: null,
      restMin: 10,
      sessions: 0,
      activeSessions: 0,
      singleActionSessions: 0,
      decisions: 0,
    });
  });
  test("renderStatus is one line in the spec's field order with a newline", async () => {
    const { s } = await statusAt([], "2026-09-14T09:15:00.000Z");
    expect(renderStatus(s)).toBe(
      '{"schema":1,"asOf":"2026-09-14T09:15:00.000Z","date":"2026-09-14","hour":9,"index":null,"level":null,"peak":null,"activeMin":0,"streakMin":0,"restAt":null,"restMin":10,"sessions":0,"activeSessions":0,"singleActionSessions":0,"decisions":0}\n',
    );
  });
  test("the peak counts the last sixty minutes too, so the index is never above it", async () => {
    // Three sessions prompting every two minutes from 13:32 to 14:30: each
    // calendar hour holds half the run, the sixty minutes ending at 14:31 hold
    // all of it and score above both. Mutation: peak = day.peak.
    const run = Array.from({ length: 30 }, (_, i) => {
      const at = new Date(Date.UTC(2026, 8, 14, 13, 32 + i * 2)).toISOString();
      return prompt(at, S[i % 3]!);
    });
    const { day, s } = await statusAt([transcript(run)], "2026-09-14T14:31:00.000Z");
    expect(day.peak).toBe(45); // every calendar hour scores below the last sixty minutes
    expect([s.index, s.peak]).toEqual([57, 57]);
  });
  test("decisions are the last sixty minutes', not the clock hour's", async () => {
    // Interrupts at 13:00, 13:50, 14:02 and 14:04: the sixty minutes ending at 14:05 hold three, each clock hour two.
    const A = S[0]!;
    const lines = ["2026-09-14T13:00:00.000Z", "2026-09-14T13:50:00.000Z", "2026-09-14T14:02:00.000Z", "2026-09-14T14:04:00.000Z"].flatMap((at) => [
      prompt(new Date(Date.parse(at) - 60_000).toISOString(), A),
      interrupt(at, A),
    ]);
    const { day, s } = await statusAt([transcript(lines)], "2026-09-14T14:05:00.000Z");
    expect([day.buckets[13]!.decisions, day.buckets[14]!.decisions]).toEqual([2, 2]);
    expect(s.decisions).toBe(3);
  });
  test("the index does not reset on the hour: it is the last sixty minutes, not the current bucket", async () => {
    // Thirty seconds into hour 14, which has no event of its own. Mutation this
    // pins: index from buckets[now.getHours()], which is null here.
    const { day, s } = await statusAt([t], "2026-09-14T14:00:30.000Z");
    expect(day.buckets[14]!.score).toBeNull();
    expect([s.hour, s.index, s.level]).toEqual([14, 5, "Calm"]);
  });
});

describe("status: active sessions", () => {
  const now = new Date("2026-09-14T14:00:00.000Z");
  const at = (min: number, ms = 0) => new Date(now.getTime() - min * 60_000 + ms).toISOString();
  const D = "dddddddd-4444-4444-8444-444444444444";
  const E = "eeeeeeee-5555-4555-8555-555555555555";
  const statusFor = async (lines: string[]) => {
    const { sessions, activeSessions, singleActionSessions } = (await statusAt([transcript(lines)], now.toISOString())).s;
    return { sessions, activeSessions, singleActionSessions };
  };
  const four = [prompt(at(20), S[0]!), prompt(at(19), S[0]!), prompt(at(15), S[1]!), prompt(at(12), S[2]!), assistant(at(1), E)];

  test("sessions with an own action count, agent records do not, and the latest action's session is no single", async () => {
    expect(await statusFor([...four, prompt(at(5), D)])).toEqual({ sessions: 5, activeSessions: 4, singleActionSessions: 2 });
  });
  test("with the latest action in the session of several, every single counts", async () => {
    expect(await statusFor([...four, prompt(at(10), D), prompt(at(5), S[0]!)])).toEqual({ sessions: 5, activeSessions: 4, singleActionSessions: 3 });
  });
  test("an action thirty minutes old is out, a millisecond newer is in", async () => {
    expect((await statusFor([prompt(at(30), D)])).activeSessions).toBe(0);
    expect((await statusFor([prompt(at(30, 1), D)])).activeSessions).toBe(1);
  });
  test("an answer alone makes a session active", async () => {
    expect((await statusFor([question(at(5), D, "toolu_q"), toolResult(at(4), D, "toolu_q")])).activeSessions).toBe(1);
  });
});

describe("status: the streak is live, not the hour's", () => {
  const A = "aaaaaaaa-1111-4111-8111-111111111111";
  // One run from 10:00 to 10:58, nothing after it. The hour boundary used to
  // reset the number a status line showed: hour 11 has no presence of its own.
  const run = transcript([
    ...Array.from({ length: 12 }, (_, i) => prompt(`2026-09-14T10:${String(i * 5).padStart(2, "0")}:00.000Z`, A)),
    prompt("2026-09-14T10:58:00.000Z", A),
  ]);

  test("five minutes after the last action the streak counts up to now, across the hour", async () => {
    const { day, s } = await statusAt([run], "2026-09-14T11:03:00.000Z");
    expect([s.hour, s.streakMin]).toEqual([11, 63]); // 10:00 to 11:03
    expect(day.buckets[11]!.streakMin).toBe(0);
  });

  test("eleven minutes after it the streak is over", async () => {
    expect((await statusAt([run], "2026-09-14T11:09:00.000Z")).s.streakMin).toBe(0);
  });

  test("the day carries its last action and the start of the run it belongs to", async () => {
    const { day } = await statusAt([run], "2026-09-14T11:03:00.000Z");
    expect(day.presence).toEqual({ lastAt: "2026-09-14T10:58:00.000Z", streakStartAt: "2026-09-14T10:00:00.000Z" });
  });

  test("a day with no presence has none", async () => {
    expect((await statusAt([], "2026-09-14T11:03:00.000Z")).day.presence).toBeNull();
  });
});

describe("status: a streak that began yesterday", () => {
  const A = "aaaaaaaa-1111-4111-8111-111111111111";
  // Just past midnight the day being reported holds nothing yet, and the action
  // that keeps the streak alive is in the look-back, before the window starts.
  const lateAction = [prompt("2026-09-13T23:58:00.000Z", A)];

  test("five minutes after midnight the streak is still running", async () => {
    expect((await statusAt([transcript(lateAction)], "2026-09-14T00:03:00.000Z")).s.streakMin).toBe(5);
  });

  test("twelve minutes after it the streak is over", async () => {
    expect((await statusAt([transcript(lateAction)], "2026-09-14T00:10:00.000Z")).s.streakMin).toBe(0);
  });

  test("the streak is measured from where it began, not from midnight", async () => {
    const run = [prompt("2026-09-13T23:50:00.000Z", A), prompt("2026-09-13T23:58:00.000Z", A)];
    const { day, s } = await statusAt([transcript(run)], "2026-09-14T00:03:00.000Z");
    expect(s.streakMin).toBe(13);
    expect(day.presence).toEqual({ lastAt: "2026-09-13T23:58:00.000Z", streakStartAt: "2026-09-13T23:50:00.000Z" });
  });

  test("a streak begun four hours before midnight is read from its start, past the three-hour look-back", async () => {
    const evening = Array.from({ length: 49 }, (_, i) => prompt(new Date(Date.parse("2026-09-13T20:00:00.000Z") + i * 300_000).toISOString(), A));
    expect((await statusAt([transcript(evening)], "2026-09-14T00:03:00.000Z")).s.streakMin).toBe(243); // 20:00 to 00:03
  });

  test("yesterday's action counts for nothing else", async () => {
    const { day } = await statusAt([transcript(lateAction)], "2026-09-14T00:03:00.000Z");
    expect([day.activeMin, day.totals.prompts, day.buckets[0]!.streakMin, day.peak]).toEqual([0, 0, 0, null]);
  });

  test("an action of the day's own wins over the one carried in", async () => {
    const { day } = await statusAt([transcript([...lateAction, prompt("2026-09-14T00:05:00.000Z", A)])], "2026-09-14T00:07:00.000Z");
    expect(day.presence).toEqual({ lastAt: "2026-09-14T00:05:00.000Z", streakStartAt: "2026-09-13T23:58:00.000Z" });
  });
});

describe("status: the streak stays inside the reader contract", () => {
  const A = "aaaaaaaa-1111-4111-8111-111111111111";
  // A prompt every five minutes from 20:00 the day before to 23:45: nearly 28
  // hours. The reader contract bounds streakMin to 0..1500, and a reader treats
  // anything above as no data, so a longer streak is written as 1500.
  const marathon = Array.from({ length: 12 * 28 - 2 }, (_, i) => prompt(new Date(Date.parse("2026-09-13T20:00:00.000Z") + i * 300_000).toISOString(), A));

  test("a streak longer than 25 hours is written as 1500 minutes", async () => {
    const { day, s } = await statusAt([transcript(marathon)], "2026-09-14T23:50:00.000Z");
    expect(day.presence!.lastAt).toBe("2026-09-14T23:45:00.000Z");
    expect(s.streakMin).toBe(1500);
  });

  test("a streak whose first action is a few minutes past 25 hours back still reads 1500, not a few minutes under", async () => {
    // At noon the three-hour look-back from midnight is far shorter than 25 hours, so `status`
    // reads back from now; the 10:55 action is 25 h 5 min old, the next one 24 h 56 min.
    const lines = [
      prompt("2026-09-13T10:55:00.000Z", A),
      ...Array.from({ length: 300 }, (_, i) => prompt(new Date(Date.parse("2026-09-13T11:04:00.000Z") + i * 300_000).toISOString(), A)),
    ];
    expect((await statusAt([transcript(lines)], "2026-09-14T12:00:00.000Z")).s.streakMin).toBe(1500);
  });
});

describe("status: when the running streak is due a rest", () => {
  const A = "aaaaaaaa-1111-4111-8111-111111111111";
  const run = (lastMin: number) =>
    transcript(Array.from({ length: lastMin / 5 + 1 }, (_, i) => prompt(`2026-09-14T10:${String(i * 5).padStart(2, "0")}:00.000Z`, A)));

  test("25 minutes into a streak, restAt is its first action plus 40 minutes and restMin is 10", async () => {
    const { s } = await statusAt([run(25)], "2026-09-14T10:25:00.000Z");
    expect([s.streakMin, s.restAt, s.restMin]).toEqual([25, "2026-09-14T10:40:00.000Z", 10]);
  });

  test("11 minutes after the last action the streak is over and restAt is null", async () => {
    const { s } = await statusAt([run(25)], "2026-09-14T10:36:00.000Z");
    expect([s.streakMin, s.restAt, s.restMin]).toEqual([0, null, 10]);
  });

  test("two runs 5 minutes apart in one streak give the same restAt", async () => {
    const first = (await statusAt([run(25)], "2026-09-14T10:25:00.000Z")).s;
    const second = (await statusAt([run(30)], "2026-09-14T10:30:00.000Z")).s;
    expect([first.streakMin, second.streakMin]).toEqual([25, 30]);
    expect([first.restAt, second.restAt]).toEqual(["2026-09-14T10:40:00.000Z", "2026-09-14T10:40:00.000Z"]);
  });
});
