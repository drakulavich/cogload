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

1. `cogload status` prints `decisions`: the decisions of the day's `live`
   bucket, the sixty minutes ending at `asOf`. `index` and `level` already
   come from that bucket (`statusOf`), and `/cogload` prints the same count in
   its supervision phrase. The report's hour row counts the clock hour, so just
   after the hour turns it shows less.
2. A reading with `decisions` of 12 or more, in a session whose composer
   prompt passed within the last three minutes, and an armed latch shows one
   toast there:
   `12 decisions this hour. Batch the questions, or let one agent wait.`
3. The toast claims the new store key `decisionsToastAt` (a number, like
   `overToastAt`) with `ifVersion`; a session whose claim misses shows nothing.
   The latch is armed when the key is absent or when `now - decisionsToastAt`
   is 60 minutes or more, so at most one toast an hour.
4. The prompt's time comes from a new session atom `promptAt`, which
   `markPrompt` sets beside `pending` and nothing clears; the hourly latch
   keeps it from toasting twice. `pending` stays the sessions warning's own:
   `warnIfOver` clears it whenever 4 or more sessions are active and its latch
   is armed, toast or not, so the decisions check cannot share it. The check
   runs at both of `warnIfOver`'s call sites (the end of `take` and
   `readAfterPrompt`), before it, so with 4 sessions and 12 decisions one
   prompt shows the decisions toast first, then the sessions toast. No read is
   added after a prompt: the minute's reading lands inside the three minutes,
   so the toast comes at most a minute late.
5. The shared reading moves from `statusReading` to `liveReading`, the same
   object with `decisions`. A session on the old plugin rewrites
   `statusReading` without the field (`decodeStatus` keeps only the fields it
   knows), and a new session would take that reading as fresh and stay silent
   for as long as the old one keeps refreshing it. While both versions run, each
   keeps its own reading: one more `cogload status` run a minute, as when
   `reading` became `statusReading`. Nothing deletes `statusReading`.
6. A reading whose `asOf` is older than 5 minutes (`STALE_MS`) warns about
   nothing. `decodeStatus` reads `decisions` the way it reads
   `activeSessions`: absent or not an integer, the field is null and the rest
   of the line is kept, so a cogload without the field still starts a due rest
   and still shows the sessions warning, and only the decisions toast stays
   off. Rests, `skip:`, the band and the week line do not change.

## The threshold

Measured on one Mac over 90 days to 2026-12-02: 741 active hours, 203
transcript files, 1246 decision events, parsed with `parseTranscript`. For
each active clock hour the table counts two things: its own decisions, and
the highest count of any sixty-minute window ending at a minute inside it,
which is the number the plugin reads every minute.

| Decisions | Clock hours at or above | Sixty-minute windows: hours at or above | Per week (13 weeks) |
|---|---|---|---|
| 6 | 71 | 130 | 10.0 |
| 8 | 43 | 91 | 7.0 |
| 10 | 24 | 56 | 4.3 |
| **12** | 8 | 30 | 2.3 |
| 14 | 1 | 8 | 0.6 |

The clock-hour column matches the report's hour buckets. A sliding window
catches a burst across the turn of the hour, so it crosses each threshold two
to four times as often. 12 picks about two hours a week, the top 4% of active
hours: rare enough to stay a signal.

## Data and cost

One integer field in the status line (about 15 bytes a reading), one number
in the shared store, and the shared reading under a new key, about 265 bytes. No new transcript read: the `live` bucket is
already built for `index`. The plugin reads the field from the reading it
takes every minute.

## Definition of Done

- `bun src/cli/index.ts status` prints `decisions` as an integer (today it has
  no such key), equal to the `live` bucket's count.
- `claude plugin test plugin` has tests for:
  - a reading of 12 with a fresh prompt toasts once, and 11 does not;
  - a second reading 59 minutes after the toast does not toast, and one
    exactly 60 minutes after it does;
  - another session's claim of `decisionsToastAt` first means no toast here;
  - a reading of 12 whose `asOf` is 6 minutes old does not toast;
  - a line without `decisions` still starts a due rest and still shows the
    sessions warning;
  - a fresh prompt with 4 active sessions, 12 decisions and both latches armed
    shows both toasts, the decisions toast first;
  - a prompt with 4 active sessions and 11 decisions, then a reading of 12 a
    minute later, toasts the decisions warning;
  - an old session's `statusReading` without `decisions`, written just
    before this session's minute, does not stop a reading of 12 from toasting.
- `bun run check` passes.
