import { accessSync, closeSync, constants, type Dirent, fstatSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { join } from "node:path";

// What --verbose reports about the walk: transcripts seen, how many of them
// were opened only to read the tail of a file older than the window by mtime,
// and how many files or directories could not be read.
export type ScanStats = { files: number; tailChecks: number; skipped: number };
export type ScanEntry = { path: string; dev: number; ino: number; size: number; mtimeMs: number };

// A `subagents` directory holds the parent agent's conversation, not the human's.
export function scan(projects: string, cutoffMs: number, stats: ScanStats = { files: 0, tailChecks: 0, skipped: 0 }): ScanEntry[] {
  // No path in any message: the CLI never prints one. A directory that can be
  // listed but not entered (mode 444) would otherwise read as one with no activity.
  let root;
  try {
    if (!statSync(projects).isDirectory()) throw Object.assign(new Error("not a directory"), { code: "ENOTDIR" });
    accessSync(projects, constants.R_OK | constants.X_OK);
    root = readdirSync(projects, { withFileTypes: true });
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === "EACCES" || code === "EPERM") throw new Error("projects directory cannot be read (check its permissions)");
    if (code === "ENOTDIR") throw new Error("projects path is not a directory (pass --projects <dir>)");
    throw new Error("projects directory not found (pass --projects <dir>)");
  }
  const out: ScanEntry[] = [];
  collect(projects, root, cutoffMs, out, stats);
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

// One unreadable directory costs only itself. Symlinks are not followed: Claude
// Code never writes one, and following one is how a loop or $HOME would get in.
function collect(dir: string, entries: Dirent[], cutoffMs: number, out: ScanEntry[], stats: ScanStats): void {
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "subagents") continue;
      try {
        collect(full, readdirSync(full, { withFileTypes: true }), cutoffMs, out, stats);
      } catch {
        stats.skipped++;
      }
    } else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
      stats.files++;
      try {
        const st = statSync(full);
        if (st.mtimeMs < cutoffMs) {
          stats.tailChecks++;
          if (lastTimestampMs(full) < cutoffMs) continue;
        }
        out.push({ path: full, dev: st.dev, ino: st.ino, size: st.size, mtimeMs: st.mtimeMs });
      } catch {
        stats.skipped++;
      }
    }
  }
}

// mtime can be older than the records inside (sync, restore, clock skew), so for
// a file mtime would drop, the last "timestamp" in its final 64 KB decides. 64 KB
// because the last record is often a big tool result with its timestamp in front;
// most files end in a short record, so the last 4 KB is tried first.
const TAIL_BYTES = [4096, 65_536];
function lastTimestampMs(path: string): number {
  const fd = openSync(path, "r");
  try {
    const size = fstatSync(fd).size;
    let last = -Infinity;
    for (const bytes of TAIL_BYTES) {
      const start = Math.max(0, size - bytes);
      const buf = Buffer.alloc(size - start);
      readSync(fd, buf, 0, buf.length, start);
      for (const m of buf.toString("utf8").matchAll(/"timestamp":"([^"]{20,40})"/g)) {
        const ms = Date.parse(m[1]!);
        if (!Number.isNaN(ms)) last = ms;
      }
      if (last > -Infinity || start === 0) break;
    }
    return last;
  } finally {
    closeSync(fd);
  }
}
