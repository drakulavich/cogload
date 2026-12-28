import { describe, expect, test } from "bun:test";
import { files, openedWithin, runInTerminal, startedOpener, startedSh, useCardCli } from "../helpers/card-cli.ts";

useCardCli();

describe("cogload card", () => {
  test("an --out that starts with a dash reaches the opener as a file, not an option", async () => {
    const r = await runInTerminal("y\r", ["card", "--to", "2026-09-20", "--out=-card.html"]);
    expect(r.code).toBe(0);
    const lines = await openedWithin(2000);
    expect(lines).toHaveLength(1);
    expect(await startedSh()).toBe(true);
    expect(lines[0]!.startsWith("/")).toBe(true);
    expect(lines[0]!.endsWith("/-card.html")).toBe(true);
  }, 10_000);

  test("in a terminal, n and end of input exit 0 and open nothing", async () => {
    for (const answer of ["n\r", "\x04"]) {
      const r = await runInTerminal(answer, ["card", "--to", "2026-09-20", "--out", "c.html"]);
      expect(r.code).toBe(0);
      expect(r.out).toContain("open it? [Y/n] ");
      expect(r.out).not.toContain("drawing"); // a page is written, not drawn
      expect(await files()).toEqual(["c.html"]);
    }
    expect(await startedOpener()).toBe(false);
  }, 20_000);

  test("--verbose leaves the wait for an answer out of the total", async () => {
    const r = await runInTerminal("n\r", ["card", "--to", "2026-09-20", "--out", "c.html", "--verbose"], 300);
    expect(r.code).toBe(0);
    const ms: Record<string, number> = Object.fromEntries([...r.out.matchAll(/^(\w+) .* (\d+) ms\r?$/gm)].map((m) => [m[1], Number(m[2])]));
    expect(ms.total).toBeGreaterThan(0);
    expect(ms.print).toBeLessThan(300);
    const { total, ...rows } = ms;
    const sum = Object.values(rows).reduce((n, row) => n + row, 0);
    expect(Math.abs(total! - sum)).toBeLessThanOrEqual((Object.keys(rows).length + 1) / 2); // each number is rounded on its own
  }, 20_000);
});
