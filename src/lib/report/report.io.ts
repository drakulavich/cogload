import { constants } from "node:buffer";
import { open } from "node:fs/promises";
import { analyzeEvents, windowBounds } from "../metrics/index.ts";
import { tailHash, type Fresh, type Resume, type TranscriptCache, parseFrom, scan, type ScanEntry, type ScanStats } from "../transcripts/index.ts";
import type { Day, Event } from "../types.ts";

export type ReportOptions = { projects: string; to: string; days: number; now?: Date; streakFrom?: Date };
// What --verbose prints about a run: counts and milliseconds, never a path.
export type Timing = ScanStats & {
  inWindow: number;
  read: number;
  bytes: number;
  cache: { hits: number; misses: number } | null;
  startMs: number;
  markMs: number; // where the last timed step ended
  openMs?: number;
  scanMs: number;
  lookupMs: number;
  readMs: number;
  analyzeMs: number;
  saveMs: number;
  render?: { format: string; ms: number };
  writeMs?: number;
  printMs?: number;
};

// Each step starts where the last one ended, so the steps add up to the total whatever ran between them.
export function lap(timing?: Timing): number {
  if (!timing) return 0;
  const from = timing.markMs;
  timing.markMs = performance.now();
  return timing.markMs - from;
}

// Reading one file at a time left the disk idle between files: 1.6 GB took 5.4 s
// sequentially and 0.9 s in parallel. The cap keeps open files well under the limit.
export const READERS = 16;

const NEWLINE = 10;

type Read = { events: Event[]; bytes: number; fresh: Fresh | null };

// Reads up to the size at the open: a file only appended to since is cached as
// it was then, one cut or rewritten during the read is used for this run and
// never cached. null: the file is not the one `resume` was stored for, grown.
// UTF-8 decodes to at most one UTF-16 unit per byte, so a file within the
// engine's longest string always decodes; a longer one is skipped like an
// unreadable one, before its bytes are read, since decoding it would throw and
// fail the whole run.
async function readAndParse(entry: ScanEntry, cutoffMs: number, resume: Resume | null): Promise<Read | null> {
  const fh = await open(entry.path, "r");
  try {
    const before = await fh.stat();
    if (before.size > constants.MAX_STRING_LENGTH) throw new Error("longer than a string can hold");
    const start = resume?.readFrom ?? 0;
    const buffer = Buffer.allocUnsafe(Math.max(0, before.size - start));
    let n = 0;
    while (n < buffer.length) {
      const { bytesRead } = await fh.read(buffer, n, buffer.length - n, start + n);
      if (bytesRead === 0) break;
      n += bytesRead;
    }
    const after = await fh.stat();
    const stable = n === buffer.length && (after.size > before.size || (after.size === before.size && after.mtimeMs === before.mtimeMs));
    const bytes = buffer.subarray(0, n);
    if (resume && !(stable && tailHash(bytes.subarray(0, resume.size - start)).equals(resume.tail))) return null;
    const fromMs = resume?.fromMs ?? cutoffMs;
    const parsed = parseFrom(resume?.state ?? null, bytes.toString("utf8", resume ? resume.offset - start : 0), fromMs);
    const known = resume?.events ?? [];
    const events = known.concat(parsed.events);
    return {
      events,
      bytes: n,
      fresh: stable
        ? {
            entry: { path: entry.path, dev: before.dev, ino: before.ino, size: before.size, mtimeMs: before.mtimeMs },
            tail: tailHash(bytes),
            fromMs,
            events,
            offset: start + bytes.lastIndexOf(NEWLINE) + 1,
            ended: known.length + parsed.ended,
            state: parsed.state,
          }
        : null,
    };
  } finally {
    await fh.close();
  }
}

export async function report(o: ReportOptions, timing?: Timing, cache?: TranscriptCache | null): Promise<Day[]> {
  const window = { to: o.to, days: o.days, now: o.now, streakFrom: o.streakFrom };
  const { cutoffMs } = windowBounds(window);
  const stats: ScanStats = { files: 0, tailChecks: 0, skipped: 0 };
  const entries = scan(o.projects, cutoffMs, stats, cache?.tails());
  const scanMs = lap(timing);
  const found = cache ? await cache.hits(entries, cutoffMs) : null;
  const hits = found ?? new Map<string, Event[]>();
  const lookupMs = found ? lap(timing) : 0; // no row without the cache: the next step takes the time
  const misses = entries.filter((e) => !hits.has(e.path));
  const reads = new Map<string, Read>();
  let next = 0;
  let bytes = 0;
  const reader = async (): Promise<void> => {
    while (next < misses.length) {
      const entry = misses[next++]!;
      try {
        // Parsed at once, so the raw bytes of at most READERS files are in memory at once.
        const resume = cache?.resume(entry, cutoffMs) ?? null;
        const r = (resume && (await readAndParse(entry, cutoffMs, resume))) ?? (await readAndParse(entry, cutoffMs, null))!;
        bytes += r.bytes;
        reads.set(entry.path, r);
      } catch {
        stats.skipped++;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(READERS, misses.length) }, reader));
  const readMs = lap(timing);
  const fresh: Fresh[] = [];
  const events = entries.flatMap((e) => {
    const hit = hits.get(e.path);
    if (hit) return hit;
    const r = reads.get(e.path);
    if (!r) return [];
    if (r.fresh) fresh.push(r.fresh);
    return r.events;
  });
  const days = analyzeEvents(events, window);
  const analyzeMs = lap(timing);
  cache?.save(
    entries.filter((e) => hits.has(e.path)),
    fresh,
    Date.now(),
  );
  const saveMs = found ? lap(timing) : 0;
  if (timing)
    Object.assign(timing, {
      ...stats,
      inWindow: entries.length,
      read: reads.size,
      bytes,
      cache: found ? { hits: hits.size, misses: misses.length } : null,
      scanMs,
      lookupMs,
      readMs,
      analyzeMs,
      saveMs,
    });
  return days;
}
