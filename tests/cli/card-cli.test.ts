import { describe, expect, test } from "bun:test";
import { chmod, lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cardData, cardHtml, loadAssets } from "../../src/lib/card/index.ts";
import { report } from "../../src/lib/report/index.ts";
import { cwd, downloads, files, home, projects, run, runOn, runWith, useCardCli } from "../helpers/card-cli.ts";
import { prompt, writeTree } from "../helpers/transcript.ts";
import { WEBVIEW_TEST_TIMEOUT, webviewMissing } from "../helpers/webview.ts";

useCardCli();

describe("the card reads the same hours as the grid", () => {
  test("a record timestamped after the run's clock is not on the card", async () => {
    // The CLI's clock cannot be set, so the records sit around the real one: a
    // lone prompt two hours ago, then three sessions prompting every two
    // minutes an hour from now (a clock running ahead, or a synced machine).
    const now = Date.now();
    const at = (min: number) => new Date(now + min * 60_000).toISOString();
    const lines = [prompt(at(-120), "aaaaaaaa-1111-4111-8111-111111111111")];
    for (const sid of ["bbbbbbbb-1111-4111-8111-111111111111", "cccccccc-1111-4111-8111-111111111111", "dddddddd-1111-4111-8111-111111111111"]) {
      for (let m = 60; m <= 110; m += 2) lines.push(prompt(at(m), sid));
    }
    const tree = join(cwd, "tree");
    await writeTree(tree, [{ path: "-Users-me-proj/s.jsonl", lines, mtime: at(0) }]);
    const window = ["--to", at(120).slice(0, 10), "--days", "3", "--json", "--no-cache"];
    const grid = JSON.parse((await runOn(tree, ...window)).out) as { peak: number | null }[];
    const card = JSON.parse((await runOn(tree, "card", ...window)).out);
    expect(card.peak.index).toBe(Math.max(...grid.map((d) => d.peak ?? 0)));
  });
});

describe("cogload card", () => {
  test("--out x.html writes exactly the cardHtml string and prints the two lines", async () => {
    const r = await run("card", "--to", "2026-09-20", "--out", "./x.html");
    expect(r.code).toBe(0);
    expect(r.out).toBe("The Marathoner: Longest streak 7h53m without a break, 68% of your hours calm.\nwrote x.html\n");
    const expected = cardHtml(cardData(await report({ projects, to: "2026-09-20", days: 14 }), { days: 14 })!, await loadAssets());
    expect(await readFile(join(cwd, "x.html"), "utf8")).toBe(expected);
  });

  test("--out in a folder prints the file name and never the folder", async () => {
    await mkdir(join(cwd, "secret-client"));
    const r = await run("card", "--to", "2026-09-20", "--out", join(cwd, "secret-client", "card.html"));
    expect(r.code).toBe(0);
    expect(r.out.endsWith("\nwrote card.html\n")).toBe(true);
    expect(r.out + r.err).not.toContain("secret-client");
  });

  test("--out X.HTML is case-insensitive and writes exactly the cardHtml string", async () => {
    const r = await run("card", "--to", "2026-09-20", "--out", "X.HTML");
    expect(r.code).toBe(0);
    expect(r.out.endsWith("wrote X.HTML\n")).toBe(true);
    const expected = cardHtml(cardData(await report({ projects, to: "2026-09-20", days: 14 }), { days: 14 })!, await loadAssets());
    expect(await readFile(join(cwd, "X.HTML"), "utf8")).toBe(expected);
  });

  test("--json prints the data with the window's dates and writes no file", async () => {
    const r = await run("card", "--to", "2026-09-20", "--json");
    expect(r.code).toBe(0);
    const j = JSON.parse(r.out);
    expect(Object.keys(j)).toEqual(["from", "to", "days", "character", "name", "sentence", "motto", "shares", "peak", "spectrum", "highlights"]);
    expect(j.from).toBe("2026-09-07");
    expect(j.to).toBe("2026-09-20");
    expect(j.days).toBe(14);
    expect(j.sentence).toBe("Longest streak 7h53m without a break, 68% of your hours calm.");
    expect(j.motto).toBe("You do not stop while it compiles.");
    expect(j.shares.marathoner).toBe(0.99); // 217.3 of 220 streak points, rounded to two decimals for the JSON
    expect(j.shares.conductor).toBe(0.31);
    expect(j.peak).toEqual({ index: 87, level: "Fried" });
    expect(j.highlights[0]).toEqual({ key: "longestStreak", value: "7h53m", caption: "longest streak" });
    expect(await files()).toEqual([]);
  });

  test("card takes the grid's window flags: --from/--to set from, to and days", async () => {
    const j = JSON.parse((await run("card", "--from", "2026-09-13", "--to", "2026-09-14", "--json")).out);
    expect([j.from, j.to, j.days]).toEqual(["2026-09-13", "2026-09-14", 2]);
    const k = JSON.parse((await run("card", "--days", "3", "--to", "2026-09-14", "--json")).out);
    expect([k.from, k.to, k.days]).toEqual(["2026-09-12", "2026-09-14", 3]);
    // The window changes the picture: the 14-day card reads 7h53m (the test above); Monday alone does not.
    expect(j.sentence).not.toContain("7h53m");
  });

  test("a pipe without --json still writes the picture", async () => {
    // Rule: card ignores the TTY default that makes the grid and a day print JSON in a pipe.
    const r = await run("card", "--to", "2026-09-20", "--out", "p.html");
    expect(r.out.endsWith("wrote p.html\n")).toBe(true);
    expect(await files()).toEqual(["p.html"]);
  });

  test.skipIf(webviewMissing !== null)(
    "without --out the card goes to Downloads and the line names the folder, not its path",
    async () => {
      const r = await run("card", "--to", "2026-09-20");
      expect(r.code).toBe(0);
      expect(r.out).toBe("The Marathoner: Longest streak 7h53m without a break, 68% of your hours calm.\nwrote cogload-card.png to Downloads\n");
      expect(await downloads()).toEqual(["cogload-card.png"]);
      expect(await files()).toEqual([]);
      const bytes = await readFile(join(home, "Downloads", "cogload-card.png"));
      expect(await new Bun.Image(bytes).metadata()).toMatchObject({ width: 2400, height: 1260, format: "png" });
    },
    WEBVIEW_TEST_TIMEOUT,
  );

  test("without a Downloads folder the default exits 1 with one line that names no path, and writes nothing", async () => {
    await rm(join(home, "Downloads"), { recursive: true });
    const r = await run("card", "--to", "2026-09-20");
    expect(r.code).toBe(1);
    expect(r.out).toBe("");
    expect(r.err).toBe("cogload: no Downloads folder: pass --out <path>\n");
    expect(await files()).toEqual([]);
    expect(await readdir(home)).not.toContain("Downloads"); // never created
  });

  test("a file named Downloads is not a Downloads folder", async () => {
    await rm(join(home, "Downloads"), { recursive: true });
    await Bun.write(join(home, "Downloads"), "");
    const r = await run("card", "--to", "2026-09-20");
    expect(r.code).toBe(1);
    expect(r.err).toBe("cogload: no Downloads folder: pass --out <path>\n");
  });

  test("--out and --json need no Downloads folder", async () => {
    await rm(join(home, "Downloads"), { recursive: true });
    const o = await run("card", "--to", "2026-09-20", "--out", "c.html");
    expect(o.code).toBe(0);
    expect(o.out.endsWith("wrote c.html\n")).toBe(true);
    expect(await files()).toEqual(["c.html"]);
    const j = await run("card", "--to", "2026-09-20", "--json");
    expect(j.code).toBe(0);
    expect(JSON.parse(j.out).name).toBe("The Marathoner");
    expect(await readdir(home)).not.toContain("Downloads"); // never created
  });

  test("an empty window exits 1 with one line that names the window, and writes nothing", async () => {
    const r = await run("card", "--to", "2026-08-20", "--days", "3", "--out", "x.html");
    expect(r.code).toBe(1);
    expect(r.out).toBe("");
    expect(r.err).toBe("cogload: no activity from 2026-08-18 to 2026-08-20\n");
    const one = await run("card", "--to", "2026-08-20", "--days", "1", "--out", "x.html");
    expect([one.code, one.err]).toEqual([1, "cogload: no activity on 2026-08-20\n"]);
    expect(await files()).toEqual([]);
  });

  test("an empty window with --json prints null and exits 0", async () => {
    const r = await run("card", "--to", "2026-08-20", "--days", "3", "--json");
    expect([r.code, r.out, r.err]).toEqual([0, "null\n", ""]);
    expect(await files()).toEqual([]);
  });

  test("bad --out values exit 2, print one stderr line without the value, and write nothing", async () => {
    for (const out of ["x.gif", "x", "a\nb.png", "\x1b[31mx.png", "x\x7f.png", ".png", "dir/.webp", ".HTML"]) {
      const r = await run("card", "--to", "2026-09-20", "--out", out);
      expect(r.code).toBe(2);
      expect(r.out).toBe("");
      expect(r.err.startsWith("cogload: --out ")).toBe(true);
      expect(r.err).toContain("run 'cogload --help' for usage");
      expect(r.err).not.toContain("\x1b");
      expect(r.err).not.toContain("a\nb");
      expect(await files()).toEqual([]);
    }
    expect((await run("card", "--to", "2026-09-20", "--out", "dir/.webp")).err.split("\n")[0]).toBe("cogload: --out needs a file name before .webp");
  });

  test("a card that cannot be written exits 1 with one line that names no path", async () => {
    // .html needs no browser engine, so this is the write and nothing else.
    const r = await run("card", "--to", "2026-09-20", "--out", join(cwd, "missing", "c.html"));
    expect(r.code).toBe(1);
    expect(r.out).toBe("");
    expect(r.err).toBe("cogload: cannot write the card: check the --out directory\n");
    expect(r.err).not.toContain(cwd);
    expect(r.err).not.toContain("ENOENT");
  });

  test("a directory that refuses the write says the same and still names no path", async () => {
    if (process.getuid?.() === 0) return; // root writes into a 0500 directory anyway
    const locked = join(cwd, "locked");
    await mkdir(locked);
    await chmod(locked, 0o500);
    try {
      const r = await run("card", "--to", "2026-09-20", "--out", join(locked, "c.html"));
      expect(r.code).toBe(1);
      expect(r.out).toBe("");
      expect(r.err).toBe("cogload: cannot write the card: check the --out directory\n");
      expect(r.err).not.toContain(cwd);
      expect(r.err).not.toContain("EACCES");
    } finally {
      await chmod(locked, 0o700).catch(() => {});
    }
  });

  // The rendered bytes take a different write from the .html page above, so
  // the picture needs its own proof that no path reaches stderr.
  test.skipIf(webviewMissing !== null)(
    "a picture into a missing directory says the same and names no path",
    async () => {
      const r = await run("card", "--to", "2026-09-20", "--out", join(cwd, "missing", "c.png"));
      expect(r.code).toBe(1);
      expect(r.out).toBe("");
      expect(r.err).toBe("cogload: cannot write the card: check the --out directory\n");
      expect(r.err).not.toContain(cwd);
      expect(r.err).not.toContain("ENOENT");
    },
    WEBVIEW_TEST_TIMEOUT,
  );

  test("a picture into a missing directory fails before the draw", async () => {
    // The draw's first step is a page in TMPDIR, so with none its line would be the one printed.
    const r = await runWith({ TMPDIR: join(cwd, "no-tmp") }, "card", "--to", "2026-09-20", "--out", join(cwd, "missing", "c.png"));
    expect(r.code).toBe(1);
    expect(r.err).toBe("cogload: cannot write the card: check the --out directory\n");
  });

  // root writes into a 0500 directory anyway
  test.skipIf(webviewMissing !== null || process.getuid?.() === 0)(
    "a picture into a locked directory says the same and names no path",
    async () => {
      const locked = join(cwd, "locked-png");
      await mkdir(locked);
      await chmod(locked, 0o500);
      try {
        const l = await run("card", "--to", "2026-09-20", "--out", join(locked, "c.png"));
        expect(l.code).toBe(1);
        expect(l.out).toBe("");
        expect(l.err).toBe("cogload: cannot write the card: check the --out directory\n");
        expect(l.err).not.toContain(cwd);
        expect(l.err).not.toContain("EACCES");
      } finally {
        await chmod(locked, 0o700).catch(() => {});
      }
    },
    WEBVIEW_TEST_TIMEOUT,
  );

  test.skipIf(webviewMissing !== null)(
    "a picture leaves no page behind in the temporary directory, drawn or not",
    async () => {
      const tmp = await mkdtemp(join(tmpdir(), "cogload-tmp-"));
      try {
        const drawn = await runWith({ TMPDIR: tmp }, "card", "--to", "2026-09-20", "--out", "c.png");
        expect(drawn.code).toBe(0);
        await mkdir(join(cwd, "taken.png")); // a directory in the way fails the write after the draw
        const unwritable = await runWith({ TMPDIR: tmp }, "card", "--to", "2026-09-20", "--out", "taken.png");
        expect(unwritable.code).toBe(1);
        expect((await readdir(tmp)).filter((name) => name.startsWith("cogload-card-"))).toEqual([]);
      } finally {
        await rm(tmp, { recursive: true, force: true });
      }
    },
    WEBVIEW_TEST_TIMEOUT,
  );

  test("a symlink at --out is replaced by the card, its target untouched", async () => {
    await writeFile(join(cwd, "victim.txt"), "precious\n");
    await symlink(join(cwd, "victim.txt"), join(cwd, "c.html"));
    const r = await run("card", "--to", "2026-09-20", "--out", "c.html");
    expect(r.code).toBe(0);
    expect(await readFile(join(cwd, "victim.txt"), "utf8")).toBe("precious\n");
    expect((await lstat(join(cwd, "c.html"))).isFile()).toBe(true);
    expect(await files()).toEqual(["c.html", "victim.txt"]); // no temporary file left
  });

  test.skipIf(webviewMissing !== null)(
    "a symlink at the default card in Downloads is replaced, its target untouched",
    async () => {
      // An unpacked archive can leave a link by that name in Downloads.
      await writeFile(join(home, "victim.txt"), "precious\n");
      await symlink(join(home, "victim.txt"), join(home, "Downloads", "cogload-card.png"));
      const r = await run("card", "--to", "2026-09-20");
      expect(r.code).toBe(0);
      expect(await readFile(join(home, "victim.txt"), "utf8")).toBe("precious\n");
      expect((await lstat(join(home, "Downloads", "cogload-card.png"))).isFile()).toBe(true);
      expect(await downloads()).toEqual(["cogload-card.png"]);
    },
    WEBVIEW_TEST_TIMEOUT,
  );

  test.skipIf(webviewMissing !== null)(
    "without --out, a card Downloads cannot take names Downloads, not a flag the person never used",
    async () => {
      await mkdir(join(home, "Downloads", "cogload-card.png")); // a directory in the way
      const r = await run("card", "--to", "2026-09-20");
      expect(r.code).toBe(1);
      expect(r.out).toBe("");
      expect(r.err).toBe("cogload: cannot write cogload-card.png to Downloads: pass --out <path>\n");
    },
    WEBVIEW_TEST_TIMEOUT,
  );
});
