// The only module that writes the status file.
import { chmod, lstat, mkdir, open, readdir, rename, unlink } from "node:fs/promises";
import { join } from "node:path";

const FAILED = "cannot write the status file";
// No run lives this long, so an older temporary file was left by a killed one.
const STALE_MS = 3_600_000;

// Atomic: a temporary file in the same directory, then a rename over the
// target, so a reader never sees a partial line and a symlink at the target is
// replaced, not written through. HOME comes from `env`, not os.homedir(), so an
// empty HOME is an error rather than a silent fallback.
export async function writeStatus(line: string, env: NodeJS.ProcessEnv): Promise<void> {
  const home = env.HOME;
  if (!home) throw new Error(FAILED);
  // The umask narrows the modes below; set it first so `mkdir` and `open` come
  // out 0700 and 0600 on the first try, with no window where a second run finds
  // a parent it cannot enter. Nothing else is written from here on.
  process.umask(0o077);
  const dir = join(home, ".claude", "cogload");
  // Unique per run: concurrent runs each rename their own complete file. Opened
  // with `wx` so a file or symlink already at the name is an error.
  const tmp = join(dir, `status.json.${process.pid}.${Math.random().toString(36).slice(2, 10)}.tmp`);
  let created = false;
  try {
    // A directory cogload creates is 0700; one that exists keeps the mode the
    // person gave it.
    if ((await mkdir(dir, { recursive: true, mode: 0o700 })) !== undefined) await chmod(dir, 0o700);
    const handle = await open(tmp, "wx", 0o600);
    created = true;
    try {
      await handle.writeFile(line);
    } finally {
      await handle.close();
    }
    await chmod(tmp, 0o600);
    await rename(tmp, join(dir, "status.json"));
  } catch {
    if (created) await unlink(tmp).catch(() => {});
    throw new Error(FAILED);
  }
  await removeStale(dir).catch(() => {});
}

async function removeStale(dir: string): Promise<void> {
  for (const name of await readdir(dir)) {
    if (!/^status\.json\..*\.tmp$/.test(name)) continue;
    const path = join(dir, name);
    try {
      if (Date.now() - (await lstat(path)).mtimeMs > STALE_MS) await unlink(path);
    } catch {}
  }
}
