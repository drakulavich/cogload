import { afterAll, afterEach, beforeAll, beforeEach } from "bun:test";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const CLI = join(import.meta.dir, "../../src/cli/index.ts");
export const projects = join(import.meta.dir, "../fixtures/busy-week/projects");
export let cwd: string;
export let home: string;

export async function run(...args: string[]): Promise<{ code: number; out: string; err: string }> {
  return runWith({}, ...args);
}
export async function runWith(env: Record<string, string>, ...args: string[]): Promise<{ code: number; out: string; err: string }> {
  const p = Bun.spawn(["bun", CLI, "--projects", projects, ...args], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, TZ: "UTC", NO_COLOR: "1", HOME: home, ...env },
  });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code, out, err };
}
export const files = async () => (await readdir(cwd)).sort();
export const downloads = () => readdir(join(home, "Downloads"));

export let bin: string;
export let log: string;

const opened = async (): Promise<string[]> => {
  const text = await Bun.file(log)
    .text()
    .catch(() => "");
  return text.split("\n").filter(Boolean);
};
export async function openedWithin(ms: number): Promise<string[]> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const lines = await opened();
    if (lines.length > 0) return lines;
    await Bun.sleep(25);
  }
  return opened();
}

// cogload waits for the `sh` that starts a program, so the answer is final once cogload has exited.
export const startedSh = () => Bun.file(`${log}.sh`).exists();
// The opener's own log catches one started without `sh`.
export const startedOpener = async () => (await startedSh()) || (await opened()).length > 0;

// A run that exits without asking returns at once: a missing question fails an assertion.
export async function runInTerminal(answer: string, args: string[], answerAfterMs = 0): Promise<{ code: number; out: string; askedMs: number }> {
  let out = "";
  const startedAt = performance.now();
  const decoder = new TextDecoder();
  const p = Bun.spawn(["bun", CLI, "--projects", projects, ...args], {
    cwd,
    env: {
      ...process.env,
      TZ: "UTC",
      NO_COLOR: "1",
      HOME: home,
      PATH: `${bin}:${process.env.PATH}`,
      COGLOAD_TEST_LOG: log,
    },
    terminal: {
      cols: 200,
      rows: 24,
      data(_t, d) {
        out += decoder.decode(d);
      },
    },
  });
  while (!out.includes("open it? [Y/n] ") && p.exitCode === null) await Bun.sleep(20);
  const askedMs = performance.now() - startedAt;
  await Bun.sleep(answerAfterMs);
  if (p.exitCode === null) p.terminal!.write(answer);
  const code = await p.exited;
  p.terminal!.close();
  return { code, out, askedMs };
}

// The script points one stream away from the terminal; a run still going after `limitMs` is killed (code null).
export async function runHalfTerminal(script: string, args: string[], limitMs = 5000): Promise<{ code: number | null; out: string }> {
  let out = "";
  const decoder = new TextDecoder();
  const p = Bun.spawn(["/bin/sh", "-c", script, CLI, "--projects", projects, ...args], {
    cwd,
    env: {
      ...process.env,
      TZ: "UTC",
      NO_COLOR: "1",
      HOME: home,
      PATH: `${bin}:${process.env.PATH}`,
      COGLOAD_TEST_LOG: log,
    },
    terminal: {
      cols: 200,
      rows: 24,
      data(_t, d) {
        out += decoder.decode(d);
      },
    },
  });
  const code = await Promise.race([p.exited, Bun.sleep(limitMs).then(() => null)]);
  if (code === null) {
    p.kill();
    await p.exited;
  }
  p.terminal!.close();
  return { code, out };
}

// A tree of its own, written into `cwd`, for a card whose numbers the busy-week fixture cannot show.
export async function runOn(tree: string, ...args: string[]): Promise<{ code: number; out: string; err: string }> {
  const p = Bun.spawn(["bun", CLI, "--projects", tree, ...args], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, TZ: "UTC", NO_COLOR: "1", HOME: home },
  });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { code, out, err };
}

export function useCardCli(): void {
  beforeEach(async () => {
    cwd = await mkdtemp(join(tmpdir(), "cogload-card-"));
    home = await mkdtemp(join(tmpdir(), "cogload-home-"));
    await mkdir(join(home, "Downloads"));
  });
  afterEach(async () => {
    await rm(cwd, { recursive: true, force: true });
    await rm(home, { recursive: true, force: true });
  });
  // Warmed once: macOS checks a fresh executable for ~400 ms before running it.
  beforeAll(async () => {
    bin = await mkdtemp(join(tmpdir(), "cogload-bin-"));
    log = join(bin, "opened.log");
    for (const name of ["open", "xdg-open"]) {
      await writeFile(join(bin, name), '#!/bin/sh\nprintf \'%s\\n\' "$@" >> "$COGLOAD_TEST_LOG"\n', { mode: 0o755 });
    }
    await writeFile(join(bin, "sh"), '#!/bin/sh\nprintf started >> "$COGLOAD_TEST_LOG.sh"\nexec /bin/sh "$@"\n', { mode: 0o755 });
    Bun.spawnSync([join(bin, "sh"), "-c", ":"], { env: { ...process.env, COGLOAD_TEST_LOG: log } });
    Bun.spawnSync([join(bin, "open"), "warm"], { env: { ...process.env, COGLOAD_TEST_LOG: log } });
  });
  afterAll(() => rm(bin, { recursive: true, force: true }));
  beforeEach(async () => {
    await rm(log, { force: true });
    await rm(`${log}.sh`, { force: true });
  });
}
