# Spec: the band in fixed slots, with how long you have been active

Issue: [#330](https://github.com/drakulavich/cogload/issues/330). Changes the
band from `2026-10-03-zapara-cognitive-load-plugin-design.md`, its `rest at`
and `rest until` parts from `2026-10-04-zapara-forced-rest-design.md`, its
sessions count from `2026-11-24-cogload-active-sessions-warning-design.md` and
its active-hours parts from `2026-12-02-cognitive-load-active-hours-design.md`.

## Objective

The band shows one part after the level, the first that applies of: the
running rest, the active-hours hint, `off hours since`, `rest at`, and today's
total (`plugin/hooks/register.ts:575-581`). While a streak is running a rest is
ahead, so `rest at` wins for most of a working day and the total never shows.
On 2026-12-04 the band read `● Calm · rest at 18:15` while `status.json` held
`activeMin: 395`. Parts take each other's place, so what the band says, and
where, changes through the day, and the bare `6h35 today` leaves the reader to
guess what the number counts.

[#128](https://github.com/drakulavich/cogload/pull/128) took `active 2h20` out
of the band, with the index and the peak, to cut it to the level and the
streak; the total came back later as `today`. This spec brings the word
`active` back for the total only.

After this change the band has four slots, each with one job and one place:

```
● Heating · 6 sessions · rest at 18:15 · active for 6h35
  level     alert        next             day
```

| Slot | Shows | When |
|---|---|---|
| level | `● Calm`, `● Warming`, `● Heating`, `● Fried` | always, as now |
| alert | `6 sessions` | the active sessions count is four or more and no rest runs, as now |
| next | `rest until 18:25 (7 min)`, else `off hours since 18:00`, else `rest at 18:15` | the first that applies, with the same rules as now |
| day | `active for 6h35` | `activeMin` is above 0 |

The day slot is no longer replaced by anything: `rest at`, a running rest and
`off hours since` sit in `next`, beside it. `active for` uses the same
`activeMin` and the same format as `today` did (`45m`, `6h05`).

## Width

The band no longer switches at 50 columns. It is built from all its slots, and
while it is wider than `bodyColumns`, it drops one slot, in this order: day,
then alert, then next. The level is never dropped. The width counts every
character as one column and the dot `●` as two, since some terminals draw it
wide.

Examples, with a rest ahead, four sessions and `activeMin` 395:

| `bodyColumns` | Band | Width |
|---|---|---|
| 80 | `● Heating · 4 sessions · rest at 18:15 · active for 6h35` | 57 |
| 50 | `● Heating · 4 sessions · rest at 18:15` | 39 |
| 30 | `● Heating · rest at 18:15` | 26 |
| 20 | `● Heating` | 10 |

`NARROW` goes, with its three checks in `register.ts`.

## What leaves the band

- The active-hours hint (`active hours need an end`, `… a start like 09:00`).
  It is a setup mistake, not a signal, and its toast already shows at the first
  draw after each session start and each change in `/config`. While the mistake
  stays, the band draws as if active hours were off.
- The skips left during a rest (`· 3 skips left`). `/cogload` already prints
  them: `This week: 10 rests taken, 3 skipped (last: "go go go"), 2 skips left.`

## Data

No new data. The band reads `activeMin`, `restAt` and the sessions count from
the reading it already holds (`cogload status`), and the rest and skips from
the store keys it reads today. No store key, status field or CLI flag is added
or changed, so a session that still runs the old plugin draws its old band
from the same store.

## Cost

`plugin/tests/register.test.ts` has 53 lines with ` today`, 23 with
`skips left` and 3 with `active hours need`. The band tests among them change
their expected strings; tests of `/cogload` and of toasts keep theirs.

## Docs

`docs/reference.md` describes the band in five places (lines 60, 88, 90, 92 and 94); the README shows
`● Heating · rest at 14:52`. Each gets the slots: the examples read
`active for`, the 50-column rule becomes the trim order, the skips left and
the active-hours hint are no longer said to appear in the band.

## Definition of Done

- `claude plugin test plugin` has tests for:
  - at 80 columns with a rest ahead, four sessions and `activeMin` 395, the band
    reads `● Heating · 4 sessions · rest at 18:15 · active for 6h35`;
  - the same reading at 50, 30 and 20 columns gives the three shorter bands in
    the Width table;
  - during a rest at 80 columns: `● Heating · rest until 18:25 (7 min) · active for 6h35`,
    with no `skips left`;
  - in off hours at 80 columns: `● Calm · off hours since 18:00 · active for 6h35`;
  - with `activeFrom` set, `activeUntil` `off`, a rest ahead and `activeMin`
    395, the band at 80 columns reads `● Calm · rest at 18:15 · active for 6h35`,
    as with active hours off, and the toast still shows once;
  - with no rest ahead and `activeMin` 45, at 80 columns: `● Calm · active for 45m`;
  - with `activeMin` 0 and a rest ahead, at 80 columns: `● Calm · rest at 18:15`.
- `no index, peak or active` in `register.test.ts` still fails on `74` or
  `peak` at every width, and stops forbidding `active` and the total.
- `grep -n 'NARROW' plugin/hooks/register.ts` prints nothing.
- `grep -rn ' today"\| today`' plugin/hooks/` prints nothing.
- `bun run check` passes.
- `docs/reference.md` and the README show `active for` in every band example
  whose `activeMin` is above 0, and say nothing of a 50-column band.
