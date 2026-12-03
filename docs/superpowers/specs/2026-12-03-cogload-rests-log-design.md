# Spec: a log of rests, and rests taken and skipped in `cogload trend`

Extends `2026-10-04-zapara-forced-rest-design.md` (where a rest starts and a
skip lifts it) and the `cogload trend` command from
[#252](https://github.com/drakulavich/cogload/issues/252). Issue:
[#255](https://github.com/drakulavich/cogload/issues/255).

## Objective

On the work Mac, the 30 days from 2026-10-24 to 2026-11-22 had 93 hours with
a streak of 40 minutes or more, 17 of them two hours or more. Nobody can say
whether rests failed to start in those hours or started and were skipped. The
plugin keeps rest starts and skips in Claude Code's store only for the current
week (since Monday 00:00, #297), so no past window can be counted. Counting
has to start with a record that outlives the week.

After this change:

1. `cogload rest start --at <instant>` and `cogload rest lift --at <instant>`
   append one line to `~/.claude/cogload/rests.jsonl` and print nothing.
   `<instant>` is what `Date.prototype.toISOString` prints
   (`2026-09-15T10:00:00.000Z`; the milliseconds may be left out). The line is
   `{"at":"2026-09-15T10:00:00.000Z","event":"start"}`, 50 bytes with its
   newline (a `lift` line 49): a time and one word, no reason, prompt, session or path.
2. The plugin runs `rest start` in `startRestIfDue` right after it sets
   `restUntil`, and `rest lift` in the skip branch of `prompt.submit` right
   after it deletes `restUntil`. Both go through the `run()` that runs
   `cogload status`, with `now` from `$.clock`, and the hook does not wait for
   them: a slow or failed write never delays a prompt or a rest. The store
   keys do not change; the band, the week line and the powerbank still read
   the store.
3. `cogload trend` adds two columns to its week table, `taken` and `skipped`:

   ```
   week from   days  hours  active  heating+  prompts  taken  skipped
   Mon 31/08      7      0    0h00         0        0  not recorded
   Mon 07/09      7      0    0h00         0        0      1        1
   Mon 14/09      7     22   21h10         4      323      2        2
   ```

   `--json` gives each week `rests: { taken, skipped }`, or `rests: null` for
   a week not recorded. A week is recorded when its first day comes after the
   local date of the log's earliest line. The day of that line, and the week
   holding it, may hold rests from before the update that the log never saw,
   so that week prints `not recorded` too, never a count that looks complete. With no
   log, or none readable, every week is `null` and the text table drops both
   columns, so a cogload user without the plugin sees no change. A window
   with no scored hour still prints only its `no activity` line, as today;
   `--json` carries the weeks' rests there too.

## How the log is read

The reader parses each line, skips one that is not a JSON object with a valid
`at` and an `event` of `start` or `lift`, and sorts the rest by `at`, not by
line order: the unawaited calls of two sessions can land in either order (the
store on this Mac holds two starts 8 ms apart, the later one first). At the
same instant a `start` sorts before a `lift`. Then:

- A start less than ten minutes after the previous start joins its rest. Two
  sessions reading the same due rest can both start it before either sees the
  other's `spent`.
- A lift marks a rest skipped when it comes less than ten minutes after that
  rest's latest start; a second lift of the same rest changes nothing. A
  rest lasts `restMin`, ten minutes (`GAP_MS`), and a skip lifts only a
  rest still running, so a later lift belongs to a rest the log did not see.
  That lift is ignored.
- A rest belongs to the trend's week (its 7-day blocks counted back from
  `--to`, not Monday weeks) holding its first start's local date. Taken is the
  week's rests minus its skipped ones.

| Lines, in the order written | Rests | Why |
|---|---|---|
| `lift` 10:05, then `start` 10:00 | 1 skipped | sorted by `at` |
| `start` 14:00:00, `start` 14:00:03 | 1 taken | one rest |
| `start` 16:00, `lift` 16:30 | 1 taken | the lift is 30 minutes late |
| `lift` 08:00, `start` 08:00 | 1 skipped | a start sorts first |

## What the log holds when the code cannot help

- **Two processes append at once.** The file is opened with `O_APPEND` and
  each line goes out in one `write` of 50 bytes or fewer, which macOS and Linux keep
  whole on a local disk. Both lines land in some order; the reader's sort
  absorbs it.
- **A session started before the update runs beside a new one.** The old
  session writes only to the store. A rest it starts is missing from the log,
  and a skip of it made in a new session leaves a lift with no start within
  ten minutes, which the reader ignores. The count misses those rests until
  every old session has ended; restarting the sessions ends it. An old
  session's lift never lands on another logged rest: both versions claim the
  same `spent` in the shared store, so no second rest starts within ten
  minutes of a first, and an unlogged start that close is the same rest.
- **Claude Code quits between a rest's start and the write.** The rest is in
  the store, not the log. A skip of it after the restart is ignored as above.
- **cogload is older than the plugin.** `cogload rest` is an unknown command,
  exits 2, and the plugin ignores it. The log starts with the first rest after
  cogload is updated.
- **The write fails** (no `HOME`, a full disk, a read-only directory).
  `cogload rest` exits 1 with `cannot write the rests log`, which names no
  path, and the plugin ignores it. That rest is missing.

## Data and cost

One file, `~/.claude/cogload/rests.jsonl`, 0600 in the 0700 directory the
status file uses. It is only appended to, never rewritten or trimmed. Starts
come at most once per streak, so the 93 streak hours of the work Mac's month
are at most 93 starts, 186 if every start were doubled, plus at most 5 lifts a
week. That is under 11 KB a month and 130 KB a year. A year of lines
(2400, about 120 KB) parses and sorts in 0.5 ms on this Mac, so `trend`
reads the whole file every run. Nothing is added to the store or to the
status line.

## Commands and code

- `src/lib/rests/rests.ts`: pure. Parses lines, folds them into rests, counts
  per week of the trend's grid.
- `src/lib/rests/restlog.io.ts`: the only module that touches the file:
  append one line, read the whole file. `HOME` comes from `env`, as in
  `statusfile.io.ts`.
- `src/cli/args.ts`: `rest start|lift --at <instant>`. A missing or malformed
  `--at`, a verb other than `start` or `lift`, or any other flag is a usage
  error. A value starting with `-` is rejected (CLAUDE.md). The usage text
  gains one line: `cogload rest start|lift --at <instant>   record a rest, for the plugin`.
- `src/lib/metrics/trend.ts`: `trendOf(days, rests)` puts `rests` on each
  week; `renderTrend` prints the columns.
- `plugin/hooks/register.ts`: the two calls in item 2.
- README: "Inside Claude Code" says rests are logged for `trend`; "Privacy"
  says the log keeps the time of each rest start and skip, nothing else,
  forever, on this machine.

## Definition of Done

- `HOME=$(mktemp -d) bun src/cli/index.ts rest start --at 2026-09-15T10:00:00Z`
  exits 0 and leaves one 50-byte line in the log, mode 0600. Today it exits 2
  with `unknown flag --at`.
- `tests/cli/rests-cli.test.ts`, through the CLI only, with `TZ=UTC` (as in
  `trend-cli.test.ts`; the week of a line is its local date), `HOME` a
  temporary directory and `--projects` the busy-week fixture. It writes, in this order:
  start 2026-09-06T09:00:00Z (the earliest line); start 09-07T09:00:00Z; start
  09-10T11:00:00Z, lift 09-10T11:06:00Z; lift 09-15T10:05:00Z, start 09-15T10:00:00Z;
  start 09-16T14:00:00Z, start 09-16T14:00:03Z; start 09-17T16:00:00Z, lift
  09-17T16:30:00Z; lift 09-18T08:00:00Z, start 09-18T08:00:00Z. Then
  `trend --days 21 --to 2026-09-20 --json` gives the weeks `null`, `{ taken: 1, skipped: 1 }` and `{ taken: 2, skipped: 2 }`,
  and the text table prints the three rows above. Writing the earliest line at
  09-07T08:00:00Z instead makes the second week `null`.
- The same test, on weeks that are not Monday to Sunday: with the log above,
  `trend --days 9 --to 2026-09-18 --json` gives the 2-day block 09-10 to 09-11
  `{ taken: 0, skipped: 1 }` (the 09-10 rest) and the block 09-12 to 09-18
  `{ taken: 2, skipped: 2 }`. A count by Monday weeks fails here.
- The same test, a recorded week with no rest: with only the earliest line,
  start 09-06T09:00:00Z, the week from Mon 07/09 is `{ taken: 0, skipped: 0 }`,
  printed `0 0`, not `not recorded`.
- The same test, in a zone ahead of UTC: with `TZ=Asia/Dubai` and a new log
  of start 2026-09-06T22:00:00Z (local 09-07, the earliest line) and start
  2026-09-13T21:00:00Z (local 09-14 01:00), `trend --days 21 --to 2026-09-20
  --json` gives the week from 09-07 `null` and the week from 09-14
  `{ taken: 1, skipped: 0 }`. A count by UTC date records the first and files
  the second under 09-13.
- The same test: with the log above and an empty `--projects` directory,
  `trend --days 21 --to 2026-09-20` prints `no activity from 2026-08-31 to
  2026-09-20` and no table, and `--json` still gives the three weeks' rests.
- The same test: `trend` with no log prints the week table without `taken`
  and `skipped`; `rest start` with `--at yesterday`, `--at -x`,
  `--at 2026-02-30T10:00:00Z` (Bun's `Date.parse` takes it as 2 March), no
  `--at`, and `rest stop` exit 2 and leave no log; `--at /private/example`
  exits 2 and stderr holds neither the value nor a `/`; with `HOME` pointing at a file, `rest start` exits 1
  with `cannot write the rests log`, and stderr names no path.
- `tests/rests/rests.test.ts`: a lift 9:59 after a start skips it and one at
  10:00 does not; a start 9:59 after another joins its rest and one at 10:00
  starts a new one; starts 10:00 and 10:09, then a lift at 10:11, is one
  skipped rest (measured from the latest start, not the first); start 10:00,
  lift 10:01, lift 10:02 is one skipped rest; a start at 23:59 on a block's
  last day lifted at 00:01 counts skipped in that block, not the next;
  a torn line, an unknown event and an impossible instant
  (`{"at":"2026-02-30T10:00:00Z","event":"start"}`, before every valid line)
  are skipped, and the earliest line stays the first valid one. The reader
  and `--at` share one instant check.
- `claude plugin test plugin`, its argv compared whole: a due rest runs
  `["cogload", "rest", "start", "--at", new Date(now).toISOString()]`; a skip
  with three words runs the same with `lift`; a skip refused (two words, or no skips left)
  runs nothing; a `rest` call that never returns does not hold up the toast or
  the prompt.
- `bun run check` passes.
- After release, on this Mac: one rest and one skip in a real session leave
  two lines in `~/.claude/cogload/rests.jsonl`.

## Open questions

- Whether the engine keeps a `$.process.run` running after the hook that
  started it returns. The plugin test above uses the mock; the release check
  on this Mac settles it.
