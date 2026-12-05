import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { CLI, bin, cwd, home, log, openedWithin, projects, runHalfTerminal, useCardCli } from "../helpers/card-cli.ts";

useCardCli();

describe("cogload card", () => {
  test("in a pipe there is no question and no read from stdin", async () => {
    // stdin stays open: a run that asked would hang.
    const p = Bun.spawn(["bun", CLI, "--projects", projects, "card", "--to", "2026-09-20", "--out", "c.html"], {
      cwd,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      env: {
        ...process.env,
        TZ: "UTC",
        NO_COLOR: "1",
        HOME: home,
        PATH: `${bin}:${process.env.PATH}`,
        COGLOAD_TEST_LOG: log,
      },
    });
    const [out, code] = await Promise.all([new Response(p.stdout).text(), p.exited]);
    expect(code).toBe(0);
    expect(out.endsWith("wrote c.html\n")).toBe(true);
    expect(out).not.toContain("open it?");
    expect(await openedWithin(1000)).toEqual([]);
  }, 10_000);

  test("with stdin a terminal but stdout a file there is no question and no read", async () => {
    const r = await runHalfTerminal('exec bun "$0" "$@" > out.txt', ["card", "--to", "2026-09-20", "--out", "c.html"]);
    expect(r.code).toBe(0);
    const out = await readFile(join(cwd, "out.txt"), "utf8");
    expect(out.endsWith("wrote c.html\n")).toBe(true);
    expect(out).not.toContain("open it?");
    expect(await openedWithin(1000)).toEqual([]);
  }, 10_000);

  test("with stdout a terminal but stdin a pipe there is no question and no read", async () => {
    // A run that asked would read this "y" and open the card.
    const r = await runHalfTerminal('printf "y\\n" | exec bun "$0" "$@"', ["card", "--to", "2026-09-20", "--out", "c.html"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("wrote c.html\r\n");
    expect(r.out).not.toContain("open it?");
    expect(await openedWithin(1000)).toEqual([]);
  }, 10_000);
});
