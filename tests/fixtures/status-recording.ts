// Writes plugin/tests/status-recording.ts from tests/status/recordings.ts.
import { join } from "node:path";
import { recordings } from "../status/recordings.ts";

process.env.TZ = "UTC";
const { AFTER_A_BREAK, BUSY_WEEK, TWO_STREAKS } = await recordings();
const entries = (lines: Record<string, string>) => Object.entries(lines).map(([at, line]) => `  ${JSON.stringify(at)}: ${JSON.stringify(line)},`);
const out = join(import.meta.dir, "../../plugin/tests/status-recording.ts");
const text = [
  "// Written by tests/fixtures/status-recording.ts; tests/status/recording.test.ts fails when cogload prints otherwise.",
  "// 78 minutes of work in two sessions, then a 25-minute break.",
  `export const AFTER_A_BREAK = ${JSON.stringify(AFTER_A_BREAK)};`,
  "",
  "// Over tests/fixtures/busy-week, by asOf.",
  "export const BUSY_WEEK: Record<string, string> = {",
  ...entries(BUSY_WEEK),
  "};",
  "",
  "// One session prompting every five minutes, 09:00 to 09:45 and again from 10:00 to 11:00, by asOf.",
  "export const TWO_STREAKS: Record<string, string> = {",
  ...entries(TWO_STREAKS),
  "};",
  "",
].join("\n");
await Bun.write(out, text);
console.log(`wrote ${Object.keys(BUSY_WEEK).length} busy-week and ${Object.keys(TWO_STREAKS).length} two-streak lines`);
