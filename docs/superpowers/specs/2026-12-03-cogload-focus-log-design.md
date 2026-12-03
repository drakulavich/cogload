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

1. `cogload focus in --at <instant>` and `cogload focus out --at <instant>`
   append one line to `~/.claude/cogload/focus.jsonl` and print nothing.
   `<instant>` is checked as `cogload rest` checks it. The line is
   `{"at":"2026-12-03T10:00:00.000Z","event":"in"}`, 47 bytes with its
   newline (an `out` line 48): a time and one word, no session, path or title.
2. The plugin hears `state.set` for `{ plugin: "engine", key: "focus" }` and
   runs `focus in` for `focused` and `focus out` for `blurred`, with `now`
   from `$.clock`, through the same `run()` as `rest start`, unawaited.
   `unknown` writes nothing. `session.start` reads the engine's `focus` and
   runs `focus in` when it is `focused`, since `state.set` fires only on a
   change. `session.end` runs `focus out` only when this session's `focus` is
   `focused` and the reason is not `clear`: a `/clear` keeps the process and
   its window, and a session ending in a window without the focus says
   nothing about the window that has it.
3. Nothing reads the log in cogload. The comparison for #281 is a one-off
   script over the log and the transcripts, kept out of the repo. It takes
   each rest the gap rule counts while an agent wrote, and counts the minutes
   of its gap with no Claude Code terminal focused. It posts on #281, per Mac,
   how many of those rests had ten or more such minutes, which a focus rule
   would keep as rests, and how many had none, which it would count as work.
   The owner picks the rule from those two counts.

Only one terminal window holds the focus at a time, so the log needs no
session: sorted by `at`, with `out` before `in` at the same instant, the last
line says whether some Claude Code terminal had the focus. Switching from one
session's tab to another's writes `out` then `in`; the sort absorbs the
unawaited calls landing in either order.

```mermaid
sequenceDiagram
  participant E as engine
  participant P as plugin
  participant C as cogload focus
  E->>P: state.set focus = blurred
  P-->>C: focus out --at t (not awaited)
  C->>C: append 48 bytes to focus.jsonl
  E->>P: state.set focus = focused
  P-->>C: focus in --at t (not awaited)
```

## What the log holds when the code cannot help

- **The terminal does not report focus.** The engine gives `unknown` and the
  log stays empty. The release check below finds this on day one.
- **Claude Code crashes while focused.** No `out` is written; the next line
  from any session corrects it. The comparison treats a run of `in` longer
  than the gap being judged as unknown.
- **A session started before the update** writes nothing. Restarting the
  sessions ends it, as for the rests log.
- **cogload is older than the plugin.** `focus` is an unknown command, exits
  2, and the plugin ignores it.
- **The write fails.** `cogload focus` exits 1 with `cannot write the focus
  log`, naming no path, and the plugin ignores it.

## Data and cost

One file, `~/.claude/cogload/focus.jsonl`, 0600 in the 0700 directory,
appended to only. Nobody has counted focus changes per day yet. At 500 a day,
a busy day of switching between a terminal and a browser, the file grows
24 KB a day and 330 KB in two weeks. Each change starts one `cogload`
process, about 20 ms on this Mac (`time cogload rest start`, three runs), so
500 a day is 10 s. The first day's line count replaces this estimate
in the release check. The writer stays until the #281 rule lands; that spec
either uses the log or removes the writer and the file.

## Commands and code

- `src/lib/rests/restlog.io.ts`: the append takes the file name, so
  `rests.jsonl` and `focus.jsonl` share one writer and its mode and error.
- `src/cli/args.ts`: `focus in|out --at <instant>`, with the same usage
  errors as `rest`. The usage text gains
  `cogload focus in|out --at <instant>   record terminal focus, for the plugin`.
- `plugin/hooks/register.ts`: the `state.set` hook and the `session.start`
  and `session.end` calls.
- README "Privacy" and `PRIVACY.md`: the focus log keeps the time the
  terminal gained or lost focus, nothing else, on this machine.

## Definition of Done

- `HOME=$(mktemp -d) bun src/cli/index.ts focus in --at 2026-12-03T10:00:00Z`
  exits 0 and leaves one 47-byte line in `focus.jsonl`, mode 0600. Today it
  exits 2 with `--at applies to rest only`.
- `tests/cli/focus-cli.test.ts`, through the CLI only: `focus in` and
  `focus out` write `{"at":"2026-12-03T10:00:00.000Z","event":"in"}` and the
  `out` line in the order called, and leave `rests.jsonl` absent; `focus up`,
  `focus in --at -x` and `focus in --at /private/example` exit 2 and leave no
  file, and stderr holds neither value nor a `/`; with `HOME` pointing at a file, `focus in` exits
  1 with `cannot write the focus log` and no path. The other `--at` cases are
  `rest`'s, pinned in `rests-cli.test.ts`.
- `claude plugin test plugin`, argv compared whole: a `state.set` of `focus`
  to `blurred` runs `["cogload", "focus", "out", "--at", new Date(now).toISOString()]`,
  `focused` the same with `in`, `unknown` runs nothing, a `state.set` of
  another engine key (`mode`) runs nothing. `session.start` with `focus`
  `focused` runs `focus in`, with `blurred` nothing. `session.end` with `focus`
  `focused` runs `focus out`; with `blurred`, or with reason `clear`, nothing.
  A `focus` call that never returns does not hold up the hook.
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
  not, two sessions in tabs of one window look like one focused terminal,
  which is still the right answer for "is the person at a terminal".
