# Spec: a warning when decisions in the hour run high

Extends `2026-11-24-cogload-active-sessions-warning-design.md` (same session
choice and latch shape) and `2026-09-19-zapara-status-file-design.md` (one
field). Issue: [#277](https://github.com/drakulavich/cogload/issues/277).

## Objective

cogload counts decisions (interrupts, rejects, answered questions, plans and
mode switches, `derive.ts`) and puts them in the score's supervision part, but
nothing says when they pile up. With several agents each asking, the person
answers question after question without noticing the count. The owner asked
for a toast when the hour's decisions pass a threshold taken from their own
hours.

After this change:

1. `cogload status` prints `decisions`: the decisions of the current clock
   hour's bucket, the same number `/cogload` and the report show for it.
2. A reading with `decisions` of 10 or more, in a session whose composer prompt
   passed within the last three minutes (the `pending` mark of the sessions
   warning), and an armed latch shows one toast there:
   `12 decisions this hour. Batch the questions, or let one agent wait.`
3. The toast claims the new store key `decisionsToastAt` (a number, like
   `overToastAt`) with `ifVersion`; a session whose claim misses shows nothing.
   The latch is armed when the key is absent or 60 minutes old or more, so at
   most one toast an hour.
4. The decisions check reads the `pending` mark and leaves it; the sessions
   warning keeps clearing it as today.
5. A reading older than 5 minutes (`STALE_MS`), or from a cogload without the
   field, warns about nothing. Rests, `skip:`, the band and the week line do
   not change.

## The threshold

Measured on one Mac with `scripts/signal-stats.ts` and the report's buckets,
90 days to 2026-12-02: 733 active hours, decisions per hour p50 0, p75 2,
p90 5, max 22.

| Decisions in the hour | Active hours at or above | Share | Per week (13 weeks) |
|---|---|---|---|
| 6 | 71 | 9.7% | 5.5 |
| 8 | 42 | 5.7% | 3.2 |
| **10** | 23 | 3.1% | 1.8 |
| 12 | 7 | 1.0% | 0.5 |

10 picks about two hours a week, the top 3%: rare enough to stay a signal.
The count is per clock hour, so the toast can come only once the hour has run
that high, and a burst across two hours can stay under it in both; accepted
for one number the report already has.

## Data and cost

One integer field in the status line (about 15 bytes a reading) and one
number in the shared store. No new transcript read: the bucket is already
built for `index`. The plugin reads the field from the reading it takes every
minute.

## Definition of Done

- `bun src/cli/index.ts status` prints `decisions` as an integer (today it has
  no such key).
- `claude plugin test plugin` has tests for: a reading of 10 with a fresh
  prompt toasts once; 9 does not; a second reading within 60 minutes does not;
  another session's claim of `decisionsToastAt` first means no toast here; a
  reading without `decisions` warns about nothing; the sessions warning still
  fires after a decisions toast.
- `bun run check` passes.
