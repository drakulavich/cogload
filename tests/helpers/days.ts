import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { report, type Timing } from "../../src/lib/report/index.ts";
import type { Day } from "../../src/lib/types.ts";
import { writeTree } from "./transcript.ts";

type File = { path: string; text: string };

// The days report() returns for these transcripts in a fresh projects tree; it throws unless every file was read.
export async function reportDays(files: File[], w: { to: string; days: number; now?: Date; streakFrom?: Date }): Promise<Day[]> {
  const root = await mkdtemp(join(tmpdir(), "cogload-days-"));
  try {
    const mtime = `${w.to}T23:59:00.000Z`;
    await writeTree(
      root,
      files.map((f) => ({ path: f.path, lines: f.text.trimEnd().split("\n"), mtime })),
    );
    const timing = {} as Timing;
    const days = await report({ projects: root, ...w }, timing);
    if (timing.read !== files.length) throw new Error(`report() read ${timing.read} of ${files.length} files`);
    return days;
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
