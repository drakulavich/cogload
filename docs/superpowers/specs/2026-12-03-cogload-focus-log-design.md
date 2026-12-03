# Spec: a log of terminal focus, to choose how an agent's run counts

Issue: [#281](https://github.com/drakulavich/cogload/issues/281). Follows the
rests log (`2026-12-03-cogload-rests-log-design.md`), whose writer it reuses.

## Objective

A streak ends after ten minutes without a prompt, an interrupt, a reject or an
answer. Counted over the last 30 days, many of those ten-minute gaps had an
agent writing until less than ten minutes before the next prompt:

| Mac | Transcripts | Rests (gap rule) | Rests only while an agent ran |
|---|---|---|---|
| personal | 153 | 239 | 75 (31%) |
| work | 637 | 551 | 372 (68%) |

On the work Mac an agent writes through most gaps, 64 of the 114 longer than
three hours too, so "a rest starts when every session is idle" would almost
never start one. A transcript cannot tell whether the person watched the run
or walked away from it. The terminal's focus can, and Claude Code 2.1.334
reports it as the engine value `focus` (`focused`, `blurred`, `unknown`).

The owner chose to record focus for two weeks on both Macs before changing
the rule. This spec is that recording only. The rule itself is decided on
#281 from the counts, in its own spec.

After this change:
1. `cogload focus in --at <instant>` and `cogload focus unknown --at <instant>`
   append one line to `~/.claude/cogload/focus.jsonl` and print nothing:
   `{"at":"2026-12-03T10:00:00.000Z","focus":"in"}`, 47 bytes with its
   newline (an `unknown` line 52). A time and one word: no session, path or
   title.
2. Only with the plugin setting `focusLog` turned on (`/config
   cognitive-load.focusLog=true`, a boolean in `userConfig`, `false` by
   default), the plugin's minute timer (`REFRESH_MS`, one per session, started in
   `session.start`) reads the engine's `focus` on each tick. `focused` runs
   `focus in`, `blurred` runs nothing, and anything else (`unknown`, or no
   value where the host serves none) runs `focus unknown`,
   with `now` from `$.clock`, through the same `run()` as `rest start`,
   unawaited.
3. Nothing reads the log in cogload. After two weeks a one-off script, kept
   out of the repo, sets each rest the gap rule counted while an agent wrote
   against the minutes the log says a terminal was focused, and posts the
   counts on #281 per Mac. How it treats partial minutes, unknown minutes
   and the days before logging began is that script's to settle on #281,
   with the data in hand; this spec only has to record the samples.

Nobody who has not turned the setting on gets a file, a process or a line:
the log is for the owner's two Macs and #281, not for every user.

A sample says only "a Claude Code window was focused in this minute". It
needs no identity and no order: two sessions in one window write two lines
for the same minute, which count once; a session that ends, crashes or
reloads stops writing, which is what an unfocused terminal looks like too;
a reload's new timer goes on writing for the same window.

```mermaid
sequenceDiagram
  participant T as minute timer
  participant P as plugin
  participant C as cogload focus
  T->>P: tick
  P->>P: read engine focus
  alt focused
    P-->>C: focus in --at t (not awaited)
  else unknown
    P-->>C: focus unknown --at t (not awaited)
  else blurred
    P->>P: nothing
  end
```

## What the log holds when the code cannot help

- **The terminal does not report focus.** The log holds `unknown` lines only,
  and the release check below finds this on day one.
- **A minute timer is late or a tick is skipped** (the Mac sleeps, the
  process is busy). That minute has no line and counts as not focused. A
  sleeping Mac has no one at it either.
- **Focus held for part of a minute.** A tick sees the focus at one instant,
  so a minute counts focused or away by that instant, and the count is an
  estimate of the time focused. Each minute can be wrong, not only one per
  gap: a person who glances at the terminal every minute may be read as
  focused throughout, or as away throughout. Which way and how far this
  leans a count is unknown, and the post on #281 says so. Focus changes
  with their times would be exact, but then every session's start, end,
  reload and crash needs an identity and a rule of its own.
- **A session started before the update** writes nothing. Restarting the
  sessions ends it, as for the rests log.
- **cogload is older than the plugin.** `focus` is an unknown command, exits
  2, and the plugin ignores it.
- **The write fails.** `cogload focus` exits 1 with `cannot write the focus
  log`, naming no path, and the plugin ignores it.

## Data and cost

One file, `~/.claude/cogload/focus.jsonl`, 0600 in the 0700 directory,
appended to only. One line per focused minute per session: eight focused
hours with two sessions in a window is 960 lines, 45 KB a day, 630 KB in
two weeks (estimate; the first day's count replaces it). Each line starts
one `cogload` process, about 20 ms on this Mac (`time cogload rest start`,
three runs), so 960 a day is 19 s. The writer stays until the #281 rule
lands; that spec either uses the log or removes the writer and the file.

## Commands and code

- `src/lib/rests/restlog.io.ts`: the append takes the file name, so
  `rests.jsonl` and `focus.jsonl` share one writer and its mode and error.
- `src/cli/args.ts`: `focus in|unknown --at <instant>`, `--at` checked as for
  `rest`. The usage text gains
  `cogload focus in|unknown --at <instant>   record terminal focus, for the plugin`.
- `plugin/hooks/register.ts`: the read and the call in the minute tick.
- README "Privacy" and `PRIVACY.md`: the focus log keeps each minute a
  Claude Code terminal had the focus, nothing else, on this machine.

## Definition of Done

- `HOME=$(mktemp -d) bun src/cli/index.ts focus in --at 2026-12-03T10:00:00Z`
  exits 0 and leaves one 47-byte line in `focus.jsonl`, mode 0600. Today it
  exits 2 with `--at applies to rest only`.
- `tests/cli/focus-cli.test.ts`, through the CLI only: `focus in` and
  `focus unknown` write `{"at":"2026-12-03T10:00:00.000Z","focus":"in"}` and
  the `unknown` line in the order called, and leave `rests.jsonl` absent.
  `focus out`, `focus in` with no `--at`, `--at -x`,
  `--at 2026-02-30T10:00:00Z` and `--at /private/example` exit 2 and leave no file, and stderr holds no
  value and no `/`. With `HOME` pointing at a file, `focus in` exits 1 with
  `cannot write the focus log` and no path.
- `claude plugin test plugin`, argv compared whole: a tick with the engine's
  `focus` at `focused` runs `["cogload", "focus", "in", "--at", new Date(now).toISOString()]`,
  at `unknown` or with no value the same with `unknown`, at `blurred` no
  `focus` call. A
  `focus` call that never returns does not hold up the tick's `status` work.
- `claude plugin test plugin`: with `focusLog` left at its default, a tick
  with `focus` at `focused` runs no `focus` call; the cases above run with
  `focusLog: true`.
- `bun run check` passes.
- After release, on both Macs: a day of work leaves `in` lines in
  `~/.claude/cogload/focus.jsonl`; its line count goes on #281 in place of
  the estimate.

## Open questions

- Whether a plugin may read the engine's `focus` with `$.state.get` without a
  declaration in `plugin.json` (the types say a mod reads it "if its mod may
  read the value"). The plugin test settles what the mock allows; an
  interactive `claude --plugin-dir plugin` run with a window switch settles
  the engine.
