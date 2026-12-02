import { afterEach, expect, test } from "bun:test";
import { hoursOf, offSince } from "../../plugin/hooks/hours.ts";

afterEach(() => {
  process.env.TZ = "UTC";
});

const NIGHT = hoursOf({ activeFrom: "22:00", activeUntil: "02:30" });

test("on the spring-forward night an end in the skipped hour starts the off period at the jump", () => {
  process.env.TZ = "Europe/Berlin";
  // 2027-03-28: 02:00 CET jumps to 03:00 CEST, so 02:30 never shows on the clock.
  expect(offSince(NIGHT, Date.parse("2027-03-28T01:10:00.000Z"))).toBe(Date.parse("2027-03-28T01:00:00.000Z"));
});

test("a week later the same hours start the off period at 02:30", () => {
  process.env.TZ = "Europe/Berlin";
  expect(offSince(NIGHT, Date.parse("2027-04-04T01:10:00.000Z"))).toBe(Date.parse("2027-04-04T00:30:00.000Z"));
});
