import { statSync } from "node:fs";
import { join } from "node:path";

export function projectsIn(dir: string): string {
  const inner = join(dir, "projects");
  try {
    if (statSync(inner).isDirectory()) return inner;
  } catch {}
  return dir;
}
