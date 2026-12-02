import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Day } from "../../src/lib/types.ts";
import { writeTree } from "./transcript.ts";

export const CLI = join(import.meta.dir, "../../src/cli/index.ts");

type File = { path: string; text: string };

// The days `cogload --json` prints for these transcripts, each written under its own path in a fresh projects tree.
export async function cogloadDays(files: File[], w: { to: string; days: number }): Promise<Day[]> {
  const root = await mkdtemp(join(tmpdir(), "cogload-days-"));
  try {
    const mtime = `${w.to}T23:59:00.000Z`;
    await writeTree(
      root,
      files.map((f) => ({ path: f.path, lines: f.text.trimEnd().split("\n"), mtime })),
    );
    const p = Bun.spawn(["bun", CLI, "--projects", root, "--to", w.to, "--days", String(w.days), "--json", "--no-cache"], {
      env: { ...process.env, TZ: "UTC", NO_COLOR: "1" },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    if (code !== 0) throw new Error(`cogload exited ${code}: ${err}`);
    const parsed = JSON.parse(out) as Day[] | Day;
    return Array.isArray(parsed) ? parsed : [parsed];
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
