import { accessSync, closeSync, constants, type Dirent, type Stats, fstatSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { join } from "node:path";

// What --verbose reports about the walk: transcripts seen, how many of them
// were opened only to read the tail of a file older than the window by mtime,
// and how many files or directories could not be read.
export type ScanStats = { files: number; tailChecks: number; skipped: number };
export type ScanEntry = { path: string; dev: number; ino: number; size: number; mtimeMs: number };

// Last timestamps earlier runs read, by the file's stat. What a run did not ask for is dropped at its save.
export type Tails = {
  get(st: Stats): number | undefined;
  add(st: Stats, lastMs: number): void;
  save(): void;
};

export function scan(projects: string, cutoffMs: number, stats: ScanStats = { files: 0, tailChecks: 0, skipped: 0 }, tails?: Tails): ScanEntry[] {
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
  // Symlinks are not followed: one could bring in transcripts from outside the root.
  for (const entry of root) {
    const full = join(projects, entry.name);
    if (!entry.isDirectory()) {
      collect(full, entry, cutoffMs, out, stats, tails);
      continue;
    }
    try {
      for (const file of readdirSync(full, { withFileTypes: true })) collect(join(full, file.name), file, cutoffMs, out, stats, tails);
    } catch {
      stats.skipped++;
    }
  }
  tails?.save();
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

function collect(full: string, entry: Dirent, cutoffMs: number, out: ScanEntry[], stats: ScanStats, tails?: Tails): void {
  if (!entry.isFile() || !entry.name.endsWith(".jsonl")) return;
  stats.files++;
  try {
    const st = statSync(full);
    let last = tails?.get(st);
    if (st.mtimeMs < cutoffMs) {
      if (last === undefined) {
        stats.tailChecks++;
        last = lastTimestampMs(full);
        tails?.add(st, last);
      }
      if (last < cutoffMs) return;
    }
    out.push({ path: full, dev: st.dev, ino: st.ino, size: st.size, mtimeMs: st.mtimeMs });
  } catch {
    stats.skipped++;
  }
}

// Raised when lastTimestampMs would answer differently for the same bytes: answers of this version outlive the code.
export const TAILS_VERSION = 1;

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
