import { describe, expect, test } from "bun:test";
import { mkdtemp, readFile, readdir, realpath, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CLI,
  bin,
  cwd,
  files,
  home,
  log,
  openedWithin,
  projects,
  run,
  runHalfTerminal,
  runInTerminal,
  runWith,
  startedOpener,
  useCardCli,
} from "../helpers/card-cli.ts";
import { WEBVIEW_TEST_TIMEOUT, webviewMissing } from "../helpers/webview.ts";

useCardCli();

describe("cogload card", () => {
  test.skipIf(webviewMissing !== null)(
    "Ctrl-C while the card is drawn leaves no page in the temporary directory",
    async () => {
      const tmp = await mkdtemp(join(tmpdir(), "cogload-tmp-"));
      try {
        const p = Bun.spawn(["bun", CLI, "--projects", projects, "card", "--to", "2026-09-20", "--out", "c.png"], {
          cwd,
          stdout: "pipe",
          stderr: "pipe",
          env: { ...process.env, TZ: "UTC", NO_COLOR: "1", HOME: home, TMPDIR: tmp },
        });
        const pages = async () => (await readdir(tmp)).filter((name) => name.startsWith("cogload-card-"));
        // The page is written before the engine starts, and drawing takes a second.
        while ((await pages()).length === 0 && p.exitCode === null) await Bun.sleep(5);
        expect(p.exitCode).toBeNull();
        p.kill("SIGINT");
        expect(await p.exited).toBe(130);
        expect(await pages()).toEqual([]);
        expect(await files()).toEqual([]);
      } finally {
        await rm(tmp, { recursive: true, force: true });
      }
    },
    WEBVIEW_TEST_TIMEOUT,
  );

  test("the card's mode is the umask's, whether or not the cache is on", async () => {
    // The cache keeps its own files private; that must not reach a card meant to be shared.
    const modeOf = async (out: string, ...flags: string[]) => {
      const p = Bun.spawn(["sh", "-c", 'umask 022; exec bun "$0" "$@"', CLI, "--projects", projects, "card", "--to", "2026-09-20", "--out", out, ...flags], {
        cwd,
        stdout: "pipe",
        stderr: "pipe",
        env: { ...process.env, TZ: "UTC", NO_COLOR: "1", HOME: home },
      });
      expect(await p.exited).toBe(0);
      return (await stat(join(cwd, out))).mode & 0o777;
    };
    expect(await modeOf("cached.html")).toBe(0o644);
    expect(await modeOf("uncached.html", "--no-cache")).toBe(0o644);
  });

  test("a picture with no writable temporary directory exits 1 with one line that names no path", async () => {
    const tmp = join(cwd, "no-such-tmp");
    const r = await runWith({ TMPDIR: tmp }, "card", "--to", "2026-09-20", "--out", "c.png");
    expect(r.code).toBe(1);
    expect(r.out).toBe("");
    expect(r.err).toBe("cogload: cannot draw the card: the temporary directory is not writable\n");
    expect(await files()).toEqual([]);
  });

  test("--json with --out is a usage error: the data is printed and the picture never written", async () => {
    for (const out of ["me.png", "me.html"]) {
      const r = await run("card", "--to", "2026-09-20", "--json", "--out", out);
      expect([r.code, r.out, r.err]).toEqual([2, "", "cogload: --json writes no file; drop --out\nrun 'cogload --help' for usage\n"]);
    }
    expect(await files()).toEqual([]);
  });

  test("--out on the grid and --explain on card are usage errors", async () => {
    expect((await run("--out", "x.png")).code).toBe(2);
    expect((await run("card", "--explain")).code).toBe(2);
    expect((await run("card", "--days", "91", "--out", "x.html")).code).toBe(2);
  });

  // Linux uses Bun's Chromium backend; a path to nothing forces its failure path.
  test.skipIf(process.platform !== "linux")("without a browser engine, card names what to install and the way around it", async () => {
    const p = Bun.spawn(["bun", CLI, "--projects", projects, "card", "--to", "2026-09-20", "--out", "c.png"], {
      cwd,
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, TZ: "UTC", NO_COLOR: "1", HOME: home, BUN_CHROME_PATH: join(cwd, "no-such-browser") },
    });
    const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    expect(code).toBe(1);
    expect(out).toBe("");
    expect(err).toBe("cogload: card needs a browser engine: install a Chromium browser such as Chrome or Edge, or write --out card.html\n");
  });

  for (const [name, format] of [
    ["x.png", "png"],
    ["x.webp", "webp"],
  ] as const) {
    test.skipIf(webviewMissing !== null)(
      `--out ${name} is a 2400x1260 picture`,
      async () => {
        const r = await run("card", "--to", "2026-09-20", "--out", name);
        expect(r.code).toBe(0);
        expect(r.out.endsWith(`wrote ${name}\n`)).toBe(true);
        expect(r.err).toBe(""); // a pipe gets no progress line
        const bytes = await readFile(join(cwd, name));
        expect(bytes.length).toBeGreaterThan(20_000);
        expect(await new Bun.Image(bytes).metadata()).toMatchObject({ width: 2400, height: 1260, format });
      },
      WEBVIEW_TEST_TIMEOUT,
    );
  }

  test.skipIf(webviewMissing !== null)(
    "in a terminal, a picture says it is being drawn and clears that line before the result",
    async () => {
      const r = await runHalfTerminal('exec bun "$0" "$@" > out.txt', ["card", "--to", "2026-09-20", "--out", "c.png"], (WEBVIEW_TEST_TIMEOUT * 2) / 3);
      expect(r.code).toBe(0);
      expect(r.out).toBe("drawing the card…\r\x1b[K");
      expect(await readFile(join(cwd, "out.txt"), "utf8")).toMatch(/^The Marathoner:.*\nwrote c\.png\n$/);
    },
    WEBVIEW_TEST_TIMEOUT,
  );

  test("in a terminal, Enter and y open the card by its absolute path", async () => {
    for (const answer of ["\r", "y\r", " YES \r"]) {
      await rm(log, { force: true });
      const r = await runInTerminal(answer, ["card", "--to", "2026-09-20", "--out", "c.html"]);
      expect(r.code).toBe(0);
      expect(r.out).toContain("wrote c.html\r\nopen it? [Y/n] ");
      const lines = await openedWithin(2000);
      expect(lines).toHaveLength(1);
      expect(lines[0]!.startsWith("/")).toBe(true);
      expect(await realpath(lines[0]!)).toBe(await realpath(join(cwd, "c.html")));
    }
  }, 20_000);

  test.skipIf(webviewMissing !== null)(
    "in a terminal, Enter pressed while the card is drawn does not answer the question",
    async () => {
      let out = "";
      const decoder = new TextDecoder();
      const p = Bun.spawn(["bun", CLI, "--projects", projects, "card", "--to", "2026-09-20", "--out", "c.png"], {
        cwd,
        env: {
          ...process.env,
          TZ: "UTC",
          NO_COLOR: "1",
          HOME: home,
          PATH: `${bin}:${process.env.PATH}`,
          COGLOAD_TEST_LOG: log,
        },
        terminal: {
          cols: 200,
          rows: 24,
          data(_t, d) {
            out += decoder.decode(d);
          },
        },
      });
      while (!out.includes("drawing the card…") && p.exitCode === null) await Bun.sleep(10);
      p.terminal!.write("\r");
      while (!out.includes("open it? [Y/n] ") && p.exitCode === null) await Bun.sleep(20);
      if (p.exitCode === null) p.terminal!.write("n\r");
      const code = await p.exited;
      p.terminal!.close();
      expect(code).toBe(0);
      expect(out).toContain("open it? [Y/n] ");
      expect(await startedOpener()).toBe(false);
    },
    WEBVIEW_TEST_TIMEOUT,
  );
});
