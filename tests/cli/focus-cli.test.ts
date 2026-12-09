import { afterEach, describe, expect, test } from "bun:test";
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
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

const ASN = "ASN:0x0-0x2a:";
// A stub lsappinfo first on PATH: `front` names ASN, and `info -only bundleID ASN` prints the lines
// macOS 27.2.1 or 26.7.3 prints; with no bundle ID it exits 1, as a failing lsappinfo does.
const INFO = {
  27: (bundle: string) => `'[ NULL ]  ${ASN} (in front) ' '    bundleID="${bundle}"'`,
  26: (bundle: string) => `'"CFBundleIdentifier"="${bundle}"'`,
};
type MacOS = keyof typeof INFO;
async function stubPath(bundle: string | null, macos: MacOS): Promise<string> {
  const dir = await tempDir();
  const body =
    bundle === null
      ? "exit 1"
      : [
          `if [ "$*" = front ]; then echo '${ASN}'; exit 0; fi`,
          `if [ "$*" = 'info -only bundleID ${ASN}' ]; then printf '%s\\n' ${INFO[macos](bundle)}; exit 0; fi`,
          "exit 1",
        ].join("\n");
  await writeFile(join(dir, "lsappinfo"), `#!/bin/sh\n${body}\n`);
  await chmod(join(dir, "lsappinfo"), 0o755);
  return `${dir}:${process.env.PATH}`;
}

async function cli(home: string, args: string[], bundle: string | null = null, macos: MacOS = 27): Promise<{ code: number; out: string; err: string }> {
  const p = Bun.spawn([process.execPath, CLI, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, TZ: "UTC", NO_COLOR: "1", HOME: home, PATH: await stubPath(bundle, macos) },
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

  test("with Rex in front, out writes a line with front true", async () => {
    const home = await tempDir();
    const r = await cli(home, ["focus", "out", "--at", "2026-12-03T10:00:00Z"], "com.superlogical.rex");
    expect(r).toEqual({ code: 0, out: "", err: "" });
    expect(await readFile(logPath(home), "utf8")).toBe('{"at":"2026-12-03T10:00:00.000Z","focus":"out","front":true}\n');
  });

  test("on macOS 26, with Rex in front, out writes a line with front true", async () => {
    const home = await tempDir();
    const r = await cli(home, ["focus", "out", "--at", "2026-12-03T10:00:00Z"], "com.superlogical.rex", 26);
    expect(r).toEqual({ code: 0, out: "", err: "" });
    expect(await readFile(logPath(home), "utf8")).toBe('{"at":"2026-12-03T10:00:00.000Z","focus":"out","front":true}\n');
  });

  test("with the login window in front, in writes front false and out writes nothing", async () => {
    const home = await tempDir();
    for (const word of ["in", "out"]) {
      const r = await cli(home, ["focus", word, "--at", "2026-12-03T10:00:00Z"], "com.apple.loginwindow");
      expect({ word, ...r }).toEqual({ word, code: 0, out: "", err: "" });
    }
    expect(await readFile(logPath(home), "utf8")).toBe('{"at":"2026-12-03T10:00:00.000Z","focus":"in","front":false}\n');
  });

  test("with lsappinfo failing, in writes a line without front and out writes nothing", async () => {
    const home = await tempDir();
    for (const word of ["out", "in"]) {
      const r = await cli(home, ["focus", word, "--at", "2026-12-03T10:00:00Z"], null);
      expect({ word, ...r }).toEqual({ word, code: 0, out: "", err: "" });
    }
    expect(await readFile(logPath(home), "utf8")).toBe('{"at":"2026-12-03T10:00:00.000Z","focus":"in"}\n');
  });

  for (const args of [
    ["focus", "sideways", "--at", "2026-12-03T10:00:00Z"],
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
