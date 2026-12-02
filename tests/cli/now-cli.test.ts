import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assistant, prompt, writeTree } from "../helpers/transcript.ts";

const CLI = join(import.meta.dir, "../../src/cli/index.ts");
const S = "aaaaaaaa-1111-4111-8111-111111111111";
let projects: string;
let home: string;

beforeAll(async () => {
  projects = await mkdtemp(join(tmpdir(), "cogload-now-proj-"));
  home = await mkdtemp(join(tmpdir(), "cogload-now-home-"));
  await writeTree(projects, [
    {
      path: "-Users-me-proj/t.jsonl",
      lines: [prompt("2026-09-14T13:00:00.000Z", S), assistant("2026-09-14T13:02:00.000Z", S), prompt("2026-09-14T13:20:00.000Z", S)],
      mtime: "2026-09-14T13:20:00.000Z",
    },
  ]);
});
afterAll(async () => {
  await rm(projects, { recursive: true, force: true });
  await rm(home, { recursive: true, force: true });
});

const status = async (now: string) => {
  const p = Bun.spawn(["bun", CLI, "status", "--projects", projects], {
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, TZ: "UTC", NO_COLOR: "1", HOME: home, COGLOAD_NOW: now },
  });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { out, err, code };
};

test("COGLOAD_NOW sets the time cogload reads as now", async () => {
  const { out, code } = await status("2026-09-14T13:30:00.000Z");
  expect(code).toBe(0);
  expect(JSON.parse(out)).toMatchObject({ asOf: "2026-09-14T13:30:00.000Z", date: "2026-09-14", hour: 13 });
});

test("a COGLOAD_NOW that is no time is refused without echoing it", async () => {
  const { err, code } = await status("yesterday-ish");
  expect(code).toBe(2);
  expect(err).toContain("COGLOAD_NOW must be a time like 2026-09-14T13:30:00Z");
  expect(err).not.toContain("yesterday-ish");
});
