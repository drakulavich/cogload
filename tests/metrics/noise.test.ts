import { describe, expect, test } from "bun:test";
import { reportDays } from "../helpers/days.ts";
import { assistant, assistantText, meta, mode, prompt, sdk, sidechain, transcript } from "../helpers/transcript.ts";

const S = "11111111-1111-4111-8111-111111111111";
const W = { to: "2026-09-14", days: 1 };
const at = (mm: string) => `2026-09-14T13:${mm}:00.000Z`;

describe("noise in transcripts", () => {
  test("isMeta messages are activity but not prompts", async () => {
    const b = (await reportDays([transcript([meta(at("00"), S), prompt(at("01"), S)])], W))[0]!.buckets[13]!;
    expect(b.prompts).toBe(1);
    expect(b.activeMin).toBe(5);
    expect(b.sessions).toBe(1);
  });

  test("isSidechain records count nothing, even in a main file", async () => {
    const b = (await reportDays([transcript([sidechain(at("00"), S)])], W))[0]!.buckets[13]!;
    expect(b.sessions).toBe(0);
    expect(b.score).toBeNull();
  });

  test("malformed lines and records without type, sessionId or timestamp are skipped", async () => {
    const good = prompt(at("10"), S);
    const b = (
      await reportDays(
        [
          transcript([
            "{not json",
            "",
            JSON.stringify({ sessionId: S, timestamp: at("01"), message: { content: "no type" } }),
            JSON.stringify({ type: "user", timestamp: at("02"), message: { content: "no session" } }),
            JSON.stringify({ type: "user", sessionId: S, message: { content: "no timestamp" } }),
            JSON.stringify({ type: "user", sessionId: S, timestamp: "yesterday", message: { content: "bad timestamp" } }),
            "[1,2,3]",
            "null",
            good,
          ]),
        ],
        W,
      )
    )[0]!.buckets[13]!;
    expect(b.prompts).toBe(1);
    expect(b.activeMin).toBe(5);
  });

  test("a UTF-8 byte order mark before the first record does not cost that record", async () => {
    // A hand-edited file saved by an editor that writes a BOM.
    const t = transcript([prompt(at("00"), S), prompt(at("01"), S)]);
    const b = (await reportDays([{ ...t, text: `\uFEFF${t.text}` }], W))[0]!.buckets[13]!;
    expect(b.prompts).toBe(2);
  });

  test("records written with spaces around their colons are read", async () => {
    const spaced = (line: string) => JSON.stringify(JSON.parse(line), null, 1).replaceAll("\n", " ").replaceAll('":', '" :  ');
    const records = [mode(S, "default"), prompt(at("00"), S), mode(S, "plan"), assistantText(at("01"), S, 120, "req_spaced")];
    expect(spaced(records[1]!)).toContain('"type" :   "user"');
    const b = (await reportDays([transcript(records.map(spaced))], W))[0]!.buckets[13]!;
    expect([b.prompts, b.modeSwitches, b.outputTokens]).toEqual([1, 1, 120]);
  });

  test("bookkeeping records are ignored", async () => {
    const b = (
      await reportDays(
        [
          transcript([
            JSON.stringify({ type: "last-prompt", leafUuid: "x", sessionId: S }),
            JSON.stringify({ type: "custom-title", customTitle: "t", sessionId: S }),
            JSON.stringify({ type: "file-history-snapshot", messageId: "m", snapshot: {}, isSnapshotUpdate: false }),
            JSON.stringify({
              type: "attachment",
              sessionId: S,
              timestamp: at("00"),
              attachment: { type: "hook_success" },
            }),
            JSON.stringify({ type: "attachment", sessionId: S, timestamp: at("00"), attachment: { type: "user" } }),
            JSON.stringify({ type: "system", subtype: "informational", sessionId: S, timestamp: at("00"), content: "x" }),
          ]),
        ],
        W,
      )
    )[0]!.buckets[13]!;
    expect(b.sessions).toBe(0);
  });

  test("a record with a second record type nested in it counts once", async () => {
    const nested = JSON.stringify({ ...JSON.parse(prompt(at("00"), S)), toolUseResult: { type: "assistant" } });
    const b = (await reportDays([transcript([nested])], W))[0]!.buckets[13]!;
    expect(b.prompts).toBe(1);
  });

  test("an empty transcript yields an empty day", async () => {
    const d = (await reportDays([transcript([])], W))[0]!;
    expect(d.peak).toBeNull();
    expect(d.mean).toBeNull();
    expect(d.activeMin).toBe(0);
  });
});

describe("headless runs", () => {
  const T = "22222222-1111-4111-8111-111111111111";
  const U = "33333333-1111-4111-8111-111111111111";

  test("claude -p and Agent SDK sessions count nothing beside the human's session", async () => {
    const b = (
      await reportDays(
        [
          transcript([prompt(at("00"), S), assistant(at("01"), S), prompt(at("30"), S)], "p/s.jsonl"),
          transcript([sdk(prompt(at("10"), T)), sdk(assistant(at("11"), T))], "p/t.jsonl"),
          transcript([sdk(prompt(at("12"), U), "sdk-ts"), sdk(assistant(at("13"), U), "sdk-ts")], "p/u.jsonl"),
        ],
        W,
      )
    )[0]!.buckets[13]!;
    expect(b.sessions).toBe(1);
    expect(b.prompts).toBe(2);
    expect(b.contextSwitches).toBe(0);
  });

  test("a session opened from the desktop app still counts", async () => {
    const b = (await reportDays([transcript([sdk(prompt(at("00"), S), "claude-desktop")])], W))[0]!.buckets[13]!;
    expect(b.sessions).toBe(1);
    expect(b.prompts).toBe(1);
  });
});
