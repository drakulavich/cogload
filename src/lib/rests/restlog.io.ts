// The only module that touches the rests and focus logs.
import { chmod, mkdir, open, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { RestEvent } from "./rests.ts";

export type Focus = "in" | "out" | "unknown";

const dirOf = (home: string) => join(home, ".claude", "cogload");

// O_APPEND and one write of under 80 bytes: two sessions appending at once each land a whole line.
async function appendLine(file: string, line: object, failed: string, env: NodeJS.ProcessEnv): Promise<void> {
  const home = env.HOME;
  if (!home) throw new Error(failed);
  process.umask(0o077);
  const dir = dirOf(home);
  try {
    if ((await mkdir(dir, { recursive: true, mode: 0o700 })) !== undefined) await chmod(dir, 0o700);
    const handle = await open(join(dir, file), "a", 0o600);
    try {
      await handle.write(`${JSON.stringify(line)}\n`);
    } finally {
      await handle.close();
    }
  } catch {
    throw new Error(failed);
  }
}

export const appendRest = (event: RestEvent, at: number, env: NodeJS.ProcessEnv): Promise<void> =>
  appendLine("rests.jsonl", { at: new Date(at).toISOString(), event }, "cannot write the rests log", env);

// `out` is logged only with a terminal in front; `front` is left out where macOS could not say.
export async function appendFocus(focus: Focus, at: number, front: boolean | null, env: NodeJS.ProcessEnv): Promise<void> {
  if (focus === "out" && front !== true) return;
  const line = { at: new Date(at).toISOString(), focus, ...(front === null ? {} : { front }) };
  await appendLine("focus.jsonl", line, "cannot write the focus log", env);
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
