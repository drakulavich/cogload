import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { report } from "../../src/lib/report/index.ts";
import type { Day } from "../../src/lib/types.ts";
import { writeTree } from "./transcript.ts";

type File = { path: string; text: string };

// The days report() reads from these transcripts, each written under its own path in a fresh projects tree.
export async function reportDays(files: File[], w: { to: string; days: number; now?: Date }): Promise<Day[]> {
  const root = await mkdtemp(join(tmpdir(), "cogload-days-"));
  try {
    const mtime = `${w.to}T23:59:00.000Z`;
    await writeTree(
      root,
      files.map((f) => ({ path: f.path, lines: f.text.trimEnd().split("\n"), mtime })),
    );
    return await report({ projects: root, ...w });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
