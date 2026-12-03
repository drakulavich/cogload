import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CLI = join(import.meta.dir, "../../src/cli/index.ts");
const dirs: string[] = [];
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});
const tempDir = async (): Promise<string> => {
  const d = await mkdtemp(join(tmpdir(), "cogload-focus-"));
  dirs.push(d);
  return d;
};

async function cli(home: string, args: string[]): Promise<{ code: number; out: string; err: string }> {
  const p = Bun.spawn(["bun", CLI, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, TZ: "UTC", NO_COLOR: "1", HOME: home },
  });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code, out, err };
}

const cogloadDir = (home: string) => join(home, ".claude", "cogload");
const logPath = (home: string) => join(cogloadDir(home), "focus.jsonl");

describe("cogload focus", () => {
  test("appends a 47-byte in line and a 52-byte unknown line in order, mode 0600", async () => {
    const home = await tempDir();
    for (const word of ["in", "unknown"]) {
      const r = await cli(home, ["focus", word, "--at", "2026-12-03T10:00:00Z"]);
      expect({ word, ...r }).toEqual({ word, code: 0, out: "", err: "" });
    }
    expect(await readFile(logPath(home), "utf8")).toBe('{"at":"2026-12-03T10:00:00.000Z","focus":"in"}\n{"at":"2026-12-03T10:00:00.000Z","focus":"unknown"}\n');
    expect((await stat(logPath(home))).mode & 0o777).toBe(0o600);
    expect(await Bun.file(join(cogloadDir(home), "rests.jsonl")).exists()).toBe(false);
  });

  for (const args of [
    ["focus", "out", "--at", "2026-12-03T10:00:00Z"],
    ["focus", "in"],
    ["focus", "in", "--at", "-x"],
    ["focus", "in", "--at", "2026-02-30T10:00:00Z"],
    ["focus", "in", "--at", "/private/example"],
  ]) {
    test(`${args.join(" ")} exits 2, writes no log and echoes no value`, async () => {
      const home = await tempDir();
      const r = await cli(home, args);
      expect([r.code, r.out]).toEqual([2, ""]);
      expect(r.err).not.toContain("/");
      expect(r.err).not.toContain("-x");
      expect(await Bun.file(logPath(home)).exists()).toBe(false);
    });
  }

  test("an unwritable log exits 1 and names no path", async () => {
    const home = await tempDir();
    const file = join(home, "not-a-dir");
    await writeFile(file, "");
    const r = await cli(file, ["focus", "in", "--at", "2026-12-03T10:00:00Z"]);
    expect(r).toEqual({ code: 1, out: "", err: "cogload: cannot write the focus log\n" });
  });
});
