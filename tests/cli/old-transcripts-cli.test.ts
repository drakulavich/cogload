import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, readFile, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prompt, writeTree } from "../helpers/transcript.ts";

// A transcript older than the window by mtime is opened once for its last
// timestamp; `N tail checks` under --verbose counts the files a run opened so.
const CLI = join(import.meta.dir, "../../src/cli/index.ts");
const DIR = "-Users-me-proj";
const OLD = "2026-08-01T09:00:00.000Z";
const IN_WINDOW = "2026-09-13T08:00:00.000Z";
const id = (name: string) => `${name.charCodeAt(0).toString(16).padStart(8, "0")}-1111-4111-8111-111111111111`;
let temps: string;

beforeAll(async () => {
  temps = await mkdtemp(join(tmpdir(), "cogload-old-"));
});
afterAll(() => rm(temps, { recursive: true, force: true }));

const put = (projects: string, name: string, at: string, mtime = at) =>
  writeTree(projects, [{ path: `${DIR}/${name}.jsonl`, lines: [prompt(at, id(name))], mtime }]);

// `now` was written inside the window, the other names on 1 August.
async function setup(...old: string[]): Promise<{ home: string; projects: string }> {
  const home = await mkdtemp(join(temps, "home-"));
  const projects = await mkdtemp(join(temps, "proj-"));
  await put(projects, "now", "2026-09-14T10:00:00.000Z");
  for (const name of old) await put(projects, name, OLD);
  return { home, projects };
}

type Run = { code: number | null; out: string; checks: number; cache: string };
async function run(home: string, projects: string, args: string[] = [], preload: string[] = []): Promise<Run> {
  const p = Bun.spawn(["bun", ...preload, CLI, "--projects", projects, "--to", "2026-09-14", "--json", "--verbose", ...args], {
    cwd: temps,
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, TZ: "UTC", NO_COLOR: "1", HOME: home },
  });
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code: p.exitCode, out, checks: Number(/, (\d+) tail checks?/.exec(err)?.[1]), cache: /^cache +(.*?)(?: +\d+ ms)?$/m.exec(err)?.[1] ?? "" };
}

function inDb<T>(home: string, use: (db: Database) => T): T {
  const db = new Database(join(home, ".claude", "cogload", "cache.db"));
  try {
    return use(db);
  } finally {
    db.close();
  }
}
const versions = (home: string) => inDb(home, (db) => db.query("SELECT version, length(answers) AS bytes FROM tails ORDER BY version").all());

test("an unchanged old transcript is opened by the first run only", async () => {
  const { home, projects } = await setup("a", "b", "c");
  const first = await run(home, projects);
  const second = await run(home, projects);
  const off = await run(home, projects, ["--no-cache"]);
  expect([first.checks, second.checks, off.checks]).toEqual([3, 0, 3]);
  expect([second.code, second.out]).toEqual([0, off.out]);
});

test("an old transcript rewritten in place with a record in the window counts, though its size and mtime are as before", async () => {
  const { home, projects } = await setup("a", "b");
  const file = join(projects, DIR, "a.jsonl");
  const before = await run(home, projects);
  const was = await stat(file);
  await writeFile(file, (await readFile(file, "utf8")).replaceAll(OLD, IN_WINDOW));
  await utimes(file, was.mtime, was.mtime);
  const now = await stat(file);
  expect([now.ino, now.size, now.mtimeMs]).toEqual([was.ino, was.size, was.mtimeMs]);
  const after = await run(home, projects);
  expect(after.checks).toBe(1);
  expect(after.out).not.toBe(before.out);
  expect(after.out).toBe((await run(home, projects, ["--no-cache"])).out);
  expect((await run(home, projects)).out).toBe(after.out);
});

test("an old transcript replaced by a restored copy with an old mtime counts by its records", async () => {
  const { home, projects } = await setup("a", "b");
  const before = await run(home, projects);
  const other = await mkdtemp(join(temps, "copy-"));
  await put(other, "a", IN_WINDOW, OLD);
  await rename(join(other, DIR, "a.jsonl"), join(projects, DIR, "a.jsonl"));
  const after = await run(home, projects);
  expect(after.checks).toBe(1);
  expect(after.out).not.toBe(before.out);
  expect(after.out).toBe((await run(home, projects, ["--no-cache"])).out);
});

test("a wide run keeps the answers only a narrow run asks for", async () => {
  const { home, projects } = await setup();
  await put(projects, "a", "2026-09-05T09:00:00.000Z");
  expect((await run(home, projects, ["--days", "1"])).checks).toBe(1);
  await put(projects, "b", OLD);
  const wide = await run(home, projects, ["--days", "28"]);
  expect(wide.checks).toBe(1);
  expect(wide.out).toBe((await run(home, projects, ["--days", "28", "--no-cache"])).out);
  expect((await run(home, projects, ["--days", "1"])).checks).toBe(0);
});

test("the answers of deleted transcripts go with the next write", async () => {
  const { home, projects } = await setup("a", "b", "c");
  await run(home, projects);
  expect(versions(home)).toEqual([{ version: 1, bytes: 3 * 48 }]);
  await rm(join(projects, DIR, "a.jsonl"));
  await rm(join(projects, DIR, "b.jsonl"));
  await put(projects, "d", OLD);
  expect((await run(home, projects)).checks).toBe(1);
  expect(versions(home)).toEqual([{ version: 1, bytes: 2 * 48 }]);
});

// Each opened transcript takes 600 ms of the run's clock and the third kills it, in name order.
async function slowDisk(): Promise<string[]> {
  const slow = join(temps, "slow.ts");
  await writeFile(
    slow,
    `const fs = require("node:fs");
const { openSync, readdirSync } = fs;
const now = performance.now.bind(performance);
let opened = 0;
performance.now = () => now() + opened * 600;
fs.readdirSync = (...a) => readdirSync(...a).sort((x, y) => (x.name < y.name ? -1 : 1));
fs.openSync = (path, ...a) => {
  if (String(path).endsWith(".jsonl") && ++opened === 3) process.kill(process.pid, "SIGKILL");
  return openSync(path, ...a);
};
`,
  );
  return ["--preload", slow];
}

test("a run killed in a slow walk leaves what it learned and what was known before", async () => {
  const { home, projects } = await setup("a", "b", "c", "d", "z");
  await run(home, projects);
  for (const name of ["a", "b", "z"]) await put(projects, name, "2026-08-02T09:00:00.000Z");
  const killed = await run(home, projects, [], await slowDisk());
  expect([killed.code, killed.out]).toEqual([null, ""]);
  const next = await run(home, projects);
  expect(next.checks).toBe(1);
  expect(next.out).toBe((await run(home, projects, ["--no-cache"])).out);
});

test("a slow walk that saved at its last read still drops the answers of deleted transcripts", async () => {
  const { home, projects } = await setup("a", "b", "c");
  await run(home, projects);
  await rm(join(projects, DIR, "a.jsonl"));
  for (const name of ["b", "c"]) await put(projects, name, "2026-08-02T09:00:00.000Z");
  const slow = await run(home, projects, [], await slowDisk());
  expect([slow.code, slow.checks]).toEqual([0, 2]);
  expect(versions(home)).toEqual([{ version: 1, bytes: 2 * 48 }]);
});

test("eight runs at once print what --no-cache prints and leave the answers for the next", async () => {
  const { home, projects } = await setup("a", "b", "c");
  const runs = await Promise.all(Array.from({ length: 8 }, (_, i) => run(home, projects, ["--days", i % 2 ? "1" : "7"])));
  const narrow = (await run(home, projects, ["--days", "1", "--no-cache"])).out;
  const wide = (await run(home, projects, ["--no-cache"])).out;
  expect(runs.map((r) => [r.code, r.out])).toEqual(runs.map((_, i) => [0, i % 2 ? narrow : wide]));
  expect((await run(home, projects)).checks).toBe(0);
});

test("a cache.db of an older cogload keeps its transcripts, and a newer cogload's answers stay", async () => {
  const { home, projects } = await setup("a", "b");
  await run(home, projects);
  inDb(home, (db) => db.run("DROP TABLE tails"));
  const upgraded = await run(home, projects);
  expect([upgraded.checks, upgraded.cache]).toEqual([2, "1 hit, 0 misses"]);
  inDb(home, (db) => db.run("UPDATE tails SET version = 2"));
  expect((await run(home, projects)).checks).toBe(2);
  expect((await run(home, projects)).checks).toBe(0);
  expect(versions(home)).toEqual([
    { version: 1, bytes: 2 * 48 },
    { version: 2, bytes: 2 * 48 },
  ]);
});

test.each(["x'010203'", "zeroblob(96)", "'text'"])("answers damaged to %s are read again", async (damage) => {
  const { home, projects } = await setup("a", "b");
  const first = await run(home, projects);
  inDb(home, (db) => db.run(`UPDATE tails SET answers = ${damage}`));
  const second = await run(home, projects);
  expect([second.code, second.out, second.checks]).toEqual([0, first.out, 2]);
  expect((await run(home, projects)).checks).toBe(0);
});

test("a cache.db corrupt only where the answers lie is replaced", async () => {
  const { home, projects } = await setup("a", "b");
  const first = await run(home, projects);
  const page = inDb(home, (db) => db.query<{ rootpage: number }, []>("SELECT rootpage FROM sqlite_schema WHERE name = 'tails'").get()!.rootpage);
  const file = join(home, ".claude", "cogload", "cache.db");
  const bytes = await readFile(file);
  bytes.fill(0xab, (page - 1) * 4096, page * 4096);
  await writeFile(file, bytes);
  const second = await run(home, projects);
  expect([second.code, second.out, second.checks]).toEqual([0, first.out, 2]);
  const third = await run(home, projects);
  expect([third.checks, third.cache]).toEqual([0, "1 hit, 0 misses"]);
});
