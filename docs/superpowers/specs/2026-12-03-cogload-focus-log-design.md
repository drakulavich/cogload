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

1. `cogload focus in|out|unknown --at <instant> --term <id> --n <n>`
   appends one line to `~/.claude/cogload/focus.jsonl` and prints nothing:
   `{"at":"2026-12-03T10:00:00.000Z","event":"in","term":"3f9a0c","n":7}`.
   `term` is six random hex digits the plugin draws when it loads, one per
   Claude Code process, derived from nothing (no session id, path or title);
   `n` counts that term's lines from 1.
2. The plugin hears `state.set` for `{ plugin: "engine", key: "focus" }` and
   runs `focus in` for `focused`, `focus out` for `blurred` and
   `focus unknown` for `unknown`, with `now` from `$.clock`, through the
   same `run()` as `rest start`, unawaited. `session.start` reads the
   engine's `focus` and writes it the same way, since `state.set` fires only
   on a change. `session.end` writes `out` unless the reason is `clear`,
   which keeps the process, its window and its term.
3. Nothing reads the log in cogload. The comparison for #281 is a one-off
   script over the log and the transcripts, kept out of the repo. It takes
   each rest the gap rule counts while an agent wrote, and counts the minutes
   of its gap with no Claude Code terminal focused. It posts on #281, per Mac,
   how many of those rests had ten or more such minutes, which a focus rule
   would keep as rests, how many had none, which it would count as work, and
   how many it could not tell. The owner picks the rule from those counts.

A term's state at an instant is the event of its line with the highest `n`
at or before it; `n` orders a term's lines whatever order the unawaited calls
landed in, and two lines at the same millisecond too. Some terminal is
focused when any term is `in`; it is unknown when none is `in` and some
term is `unknown`. Two sessions in panes of one window both report
`focused`, so the end of one leaves the other's `in` standing.

```mermaid
sequenceDiagram
  participant E as engine
  participant P as plugin
  participant C as cogload focus
  E->>P: state.set focus = blurred
  P-->>C: focus out --at t --term 3f9a0c --n 1 (not awaited)
  C->>C: append one line to focus.jsonl
  E->>P: state.set focus = focused
  P-->>C: focus in --at t --term 3f9a0c --n 2 (not awaited)
```

## What the log holds when the code cannot help

- **The terminal does not report focus.** The engine gives `unknown`, the
  log holds `unknown` lines only, and the release check below finds this on
  day one.
- **Claude Code crashes while focused.** No `out` is written for that term.
  The comparison treats a term whose last line is an `in` older than the gap
  being judged as unknown.
- **A session started before the update** writes nothing. Restarting the
  sessions ends it, as for the rests log.
- **cogload is older than the plugin.** `focus` is an unknown command, exits
  2, and the plugin ignores it.
- **The write fails.** `cogload focus` exits 1 with `cannot write the focus
  log`, naming no path, and the plugin ignores it.

## Data and cost

One file, `~/.claude/cogload/focus.jsonl`, 0600 in the 0700 directory,
appended to only. A line is 69 bytes for `in` with a one-digit `n`, 77 for
`unknown` with a four-digit one. Nobody has counted focus changes per day
yet. At 500 a day, a busy day of switching between a terminal and a browser,
the file grows 36 KB a day and 500 KB in two weeks. Each change starts one
`cogload` process, about 20 ms on this Mac (`time cogload rest start`, three
runs), so 500 a day is 10 s. The first day's line count replaces this estimate
in the release check. The writer stays until the #281 rule lands; that spec
either uses the log or removes the writer and the file.

## Commands and code

- `src/lib/rests/restlog.io.ts`: the append takes the file name, so
  `rests.jsonl` and `focus.jsonl` share one writer and its mode and error.
- `src/lib/rests/focus.ts`: pure. The line check the CLI and the reader
  share, and `focusedAt`, which the #281 script imports.
- `src/cli/args.ts`: `focus in|out|unknown --at <instant> --term <6 hex> --n <n>`.
  `--at` is checked as for `rest`; `--term` is six lowercase hex digits;
  `--n` a whole number from 1. Each is required, a value starting with `-`
  is rejected, and no error echoes a value. The usage text gains
  `cogload focus in|out|unknown --at <instant> --term <id> --n <n>   record terminal focus, for the plugin`.
- `plugin/hooks/register.ts`: `term` and the counter at module load, the
  `state.set` hook and the `session.start` and `session.end` calls.
- README "Privacy" and `PRIVACY.md`: the focus log keeps the time the
  terminal gained or lost focus, with a random id per Claude Code process and
  a counter, nothing else, on this machine.

## Definition of Done

- `HOME=$(mktemp -d) bun src/cli/index.ts focus in --at 2026-12-03T10:00:00Z --term 3f9a0c --n 1`
  exits 0 and leaves one 69-byte line in `focus.jsonl`, mode 0600. Today it
  exits 2 with `unknown flag --term`.
- `tests/cli/focus-cli.test.ts`, through the CLI only: `focus in`, `focus out`
  and `focus unknown`, each with `--term 3f9a0c` and its `--n`, write
  `{"at":"2026-12-03T10:00:00.000Z","event":"in","term":"3f9a0c","n":1}` and
  the other two lines in the order called, and leave `rests.jsonl` absent.
  `focus up`, `focus in` with no `--at`, `--at -x`, `--at /private/example`,
  no `--term`, `--term 3F9A0C`, `--term ab`, no `--n`, `--n 0` and `--n 1.5`
  exit 2 and leave no file, and stderr holds no value and no `/`. With `HOME`
  pointing at a file, `focus in` exits 1 with `cannot write the focus log`
  and no path.
- `claude plugin test plugin`, argv compared whole, `term` read from the
  first call and the same in every later one: a `state.set` of `focus` to
  `blurred` runs `["cogload", "focus", "out", "--at", new Date(now).toISOString(), "--term", term, "--n", "1"]`,
  then `focused` the same with `in` and `2`, then `unknown` with
  `unknown` and `3`; a `state.set` of another engine key (`mode`) runs
  nothing. `session.start` with `focus` `focused` runs `focus in`, with
  `blurred` `focus out`. `session.end` runs `focus out`, and with reason
  `clear` nothing. Two plugin loads get different `term`s. A `focus` call
  that never returns does not hold up the hook.
- `focus-cli.test.ts` also folds a log the way the comparison will, through
  an exported pure `focusedAt(lines, at)` in `src/lib/rests/focus.ts`
  (`true`, `false` or `null` for unknown): two terms `in`, one `out`, is
  `true`; one term `in` n 1 and `out` n 2 at the same `at`, written in
  reverse order, is `false`; `in` then `unknown` is `null` until a later `out`.
- `bun run check` passes.
- After release, on both Macs: a day of work leaves `in` and `out` lines in
  `~/.claude/cogload/focus.jsonl`; its line count goes on #281 in place of
  the 500-a-day estimate.

## Open questions

- Whether a plugin may hear `state.set` for the engine's `focus` without a
  declaration in `plugin.json` (the types say "if its mod may read the
  value"). The plugin test settles what the mock allows; an interactive
  `claude --plugin-dir plugin` run with a window switch settles the engine.
- Whether a tab switch inside one terminal window reports focus. If it does
  not, a session in a hidden tab stays `in`, which still answers "is the
  person at a terminal" right.
