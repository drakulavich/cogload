// The only module that touches the rests log.
import { chmod, mkdir, open, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { RestEvent } from "./rests.ts";

const FAILED = "cannot write the rests log";

const dirOf = (home: string) => join(home, ".claude", "cogload");

// O_APPEND and one write of under 64 bytes: two sessions appending at once each land a whole line.
export async function appendRest(event: RestEvent, at: number, env: NodeJS.ProcessEnv): Promise<void> {
  const home = env.HOME;
  if (!home) throw new Error(FAILED);
  process.umask(0o077);
  const dir = dirOf(home);
  try {
    if ((await mkdir(dir, { recursive: true, mode: 0o700 })) !== undefined) await chmod(dir, 0o700);
    const handle = await open(join(dir, "rests.jsonl"), "a", 0o600);
    try {
      await handle.write(`${JSON.stringify({ at: new Date(at).toISOString(), event })}\n`);
    } finally {
      await handle.close();
    }
  } catch {
    throw new Error(FAILED);
  }
}

// A log that is missing or unreadable reads as none: trend then shows no rest columns.
export async function readRests(env: NodeJS.ProcessEnv): Promise<string | null> {
  if (!env.HOME) return null;
  try {
    return await readFile(join(dirOf(env.HOME), "rests.jsonl"), "utf8");
  } catch {
    return null;
  }
}
