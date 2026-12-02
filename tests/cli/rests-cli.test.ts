import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CLI = join(import.meta.dir, "../../src/cli/index.ts");
const projects = join(import.meta.dir, "../fixtures/busy-week/projects");
const dirs: string[] = [];
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});
const tempDir = async (): Promise<string> => {
  const d = await mkdtemp(join(tmpdir(), "cogload-rests-"));
  dirs.push(d);
  return d;
};

async function cli(home: string, args: string[], tz = "UTC"): Promise<{ code: number; out: string; err: string }> {
  const p = Bun.spawn(["bun", CLI, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, TZ: tz, NO_COLOR: "1", HOME: home },
  });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code, out, err };
}

// Each event goes in through `cogload rest`, in the order given.
async function log(home: string, events: [string, string][], tz = "UTC"): Promise<void> {
  for (const [event, at] of events) {
    const r = await cli(home, ["rest", event, "--at", at], tz);
    expect({ event, at, ...r }).toEqual({ event, at, code: 0, out: "", err: "" });
  }
}

const logPath = (home: string) => join(home, ".claude", "cogload", "rests.jsonl");

const SPEC_LOG: [string, string][] = [
  ["start", "2026-09-06T09:00:00Z"],
  ["start", "2026-09-07T09:00:00Z"],
  ["start", "2026-09-10T11:00:00Z"],
  ["lift", "2026-09-10T11:06:00Z"],
  ["lift", "2026-09-15T10:05:00Z"],
  ["start", "2026-09-15T10:00:00Z"],
  ["start", "2026-09-16T14:00:00Z"],
  ["start", "2026-09-16T14:00:03Z"],
  ["start", "2026-09-17T16:00:00Z"],
  ["lift", "2026-09-17T16:30:00Z"],
  ["lift", "2026-09-18T08:00:00Z"],
  ["start", "2026-09-18T08:00:00Z"],
];

type Week = { from: string; rests: { taken: number; skipped: number } | null };
const weeks = async (home: string, args: string[], tz = "UTC", dir = projects): Promise<[string, Week["rests"]][]> => {
  const r = await cli(home, ["--projects", dir, "trend", ...args, "--json"], tz);
  expect(r.code).toBe(0);
  return (JSON.parse(r.out).weeks as Week[]).map((w) => [w.from, w.rests]);
};

describe("cogload rest", () => {
  test("appends one 50-byte line, mode 0600, and prints nothing", async () => {
    const home = await tempDir();
    await log(home, [["start", "2026-09-15T10:00:00Z"]]);
    const text = await readFile(logPath(home), "utf8");
    expect(text).toBe('{"at":"2026-09-15T10:00:00.000Z","event":"start"}\n');
    expect(text.length).toBe(50);
    expect((await stat(logPath(home))).mode & 0o777).toBe(0o600);
  });

  for (const args of [
    ["rest", "start", "--at", "yesterday"],
    ["rest", "start", "--at", "-x"],
    ["rest", "start", "--at", "2026-02-30T10:00:00Z"],
    ["rest", "start"],
    ["rest", "stop", "--at", "2026-09-15T10:00:00Z"],
    ["rest", "--at", "2026-09-15T10:00:00Z"],
    ["rest", "start", "--at", "2026-09-15T10:00:00Z", "--days", "3"],
    ["rest", "start", "--at", "2026-09-15T10:00:00Z", "--no-color"],
    ["trend", "--at", "2026-09-15T10:00:00Z"],
  ]) {
    test(`${args.join(" ")} exits 2 and writes no log`, async () => {
      const home = await tempDir();
      const r = await cli(home, args);
      expect([r.code, r.out]).toEqual([2, ""]);
      expect(await Bun.file(logPath(home)).exists()).toBe(false);
    });
  }

  test("an --at that is a path is not echoed", async () => {
    const home = await tempDir();
    const r = await cli(home, ["rest", "start", "--at", "/private/example"]);
    expect(r.code).toBe(2);
    expect(r.err).toContain("--at must be");
    expect(r.err).not.toContain("/");
  });

  test("an unwritable log exits 1 and names no path", async () => {
    const home = await tempDir();
    const file = join(home, "not-a-dir");
    await writeFile(file, "");
    const r = await cli(file, ["rest", "start", "--at", "2026-09-15T10:00:00Z"]);
    expect(r).toEqual({ code: 1, out: "", err: "cogload: cannot write the rests log\n" });
  });
});

describe("rests in cogload trend", () => {
  test("lines written out of order fold into the weeks the spec gives", async () => {
    const home = await tempDir();
    await log(home, SPEC_LOG);
    expect(await weeks(home, ["--days", "21", "--to", "2026-09-20"])).toEqual([
      ["2026-08-31", null],
      ["2026-09-07", { taken: 1, skipped: 1 }],
      ["2026-09-14", { taken: 2, skipped: 2 }],
    ]);
    const r = await cli(home, ["--projects", projects, "trend", "--days", "21", "--to", "2026-09-20"]);
    expect(r.out.split("\n").filter((l) => /^(week from|Mon \d\d\/\d\d +7 )/.test(l))).toEqual([
      "week from   days  hours  active  heating+  prompts  taken  skipped",
      "Mon 31/08      7      0    0h00         0        0  not recorded",
      "Mon 07/09      7      0    0h00         0        0      1        1",
      "Mon 14/09      7     22   21h10         4      323      2        2",
    ]);
  });

  test("a week that starts on the earliest line's day is not recorded", async () => {
    const home = await tempDir();
    await log(home, [["start", "2026-09-07T08:00:00Z"], ...SPEC_LOG.slice(1)]);
    expect((await weeks(home, ["--days", "21", "--to", "2026-09-20"]))[1]).toEqual(["2026-09-07", null]);
  });

  test("weeks are the trend's blocks counted back from --to, not Monday weeks", async () => {
    const home = await tempDir();
    await log(home, SPEC_LOG);
    expect(await weeks(home, ["--days", "9", "--to", "2026-09-18"])).toEqual([
      ["2026-09-10", { taken: 0, skipped: 1 }],
      ["2026-09-12", { taken: 2, skipped: 2 }],
    ]);
  });

  test("a recorded week with no rest counts zero", async () => {
    const home = await tempDir();
    await log(home, [["start", "2026-09-06T09:00:00Z"]]);
    expect(await weeks(home, ["--days", "21", "--to", "2026-09-20"])).toEqual([
      ["2026-08-31", null],
      ["2026-09-07", { taken: 0, skipped: 0 }],
      ["2026-09-14", { taken: 0, skipped: 0 }],
    ]);
    const r = await cli(home, ["--projects", projects, "trend", "--days", "21", "--to", "2026-09-20"]);
    expect(r.out).toContain("Mon 07/09      7      0    0h00         0        0      0        0");
  });

  test("a line's week is its local date", async () => {
    const home = await tempDir();
    const dubai = "Asia/Dubai";
    await log(
      home,
      [
        ["start", "2026-09-06T22:00:00Z"],
        ["start", "2026-09-13T21:00:00Z"],
      ],
      dubai,
    );
    expect(await weeks(home, ["--days", "21", "--to", "2026-09-20"], dubai)).toEqual([
      ["2026-08-31", null],
      ["2026-09-07", null],
      ["2026-09-14", { taken: 1, skipped: 0 }],
    ]);
  });

  test("a window with no activity prints only its line, and --json keeps the rests", async () => {
    const home = await tempDir();
    const empty = await tempDir();
    await log(home, SPEC_LOG);
    const r = await cli(home, ["--projects", empty, "trend", "--days", "21", "--to", "2026-09-20"]);
    expect(r.out).toContain("no activity from 2026-08-31 to 2026-09-20");
    expect(r.out).not.toContain("week from");
    expect(await weeks(home, ["--days", "21", "--to", "2026-09-20"], "UTC", empty)).toEqual([
      ["2026-08-31", null],
      ["2026-09-07", { taken: 1, skipped: 1 }],
      ["2026-09-14", { taken: 2, skipped: 2 }],
    ]);
  });

  test("with no log the week table has no rest columns", async () => {
    const home = await tempDir();
    const r = await cli(home, ["--projects", projects, "trend", "--days", "7", "--to", "2026-09-20"]);
    expect(r.out).toContain("week from   days  hours  active  heating+  prompts\n");
    expect(r.out).not.toContain("taken");
    expect(r.out).not.toContain("not recorded");
    expect(await weeks(home, ["--days", "7", "--to", "2026-09-20"])).toEqual([["2026-09-14", null]]);
  });
});
