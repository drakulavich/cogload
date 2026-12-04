# Spec: the band shows how long you have been active, next to the rest

Issue: [#330](https://github.com/drakulavich/cogload/issues/330). Changes the
band from `2026-10-03-zapara-cognitive-load-plugin-design.md` and the `rest at`
part from `2026-10-04-zapara-forced-rest-design.md`.

## Objective

The band shows one part after the level, the first that applies of: the
running rest, the active-hours hint, `off hours since`, `rest at`, and today's
total (`plugin/hooks/register.ts:575-581`). While a streak is running a rest is
ahead, so `rest at` wins for most of a working day and the total never shows.
On 2026-12-04 the band read `● Calm · rest at 18:15` while `status.json` held
`activeMin: 395`. The bare `6h35 today` also leaves the reader to guess what
the number counts.

[#128](https://github.com/drakulavich/cogload/pull/128) took `active 2h20` out of
the band, with the index and the peak, to cut it to the level and the streak;
the total came back later as `today`. This spec names it `active for` again,
so the test `no index, peak or active` in `plugin/tests/register.test.ts`
keeps forbidding the index and the peak, and stops forbidding `active` and the
total at 60 columns and up.

After this change:

1. Today's total reads `active for 6h35` in place of `6h35 today`, wherever the
   band shows it. The number is the same `activeMin`, formatted as now (`45m`,
   `6h05`).
2. From 60 columns, the total also shows after `rest at`:
   `● Calm · rest at 18:15 · active for 6h35`.
3. Below 60 columns, `rest at` shows alone, as now.

Nothing else changes: the running rest, the active-hours hint and
`off hours since` still replace the total at every width, the sessions count
stays first, and the total is left out while `activeMin` is 0.

## Width

The longest band with both parts is
`● Warming · 5 sessions · rest at 18:15 · active for 10h05`, 57 characters.
60 columns fits it with room for the level to read `Heating`. Between 50 and 59
columns the band keeps its current parts. The new threshold is a constant next
to `NARROW` (50), named `WIDE`.

| Width | Rest ahead | No rest ahead |
|---|---|---|
| under 50 | `● Calm · rest at 18:15` | `● Calm` |
| 50 to 59 | `● Calm · rest at 18:15` | `● Calm · active for 6h35` |
| 60 and up | `● Calm · rest at 18:15 · active for 6h35` | `● Calm · active for 6h35` |

## Data

No new data. The band reads `activeMin` and `restAt` from the reading it
already holds (`cogload status`, `~/.claude/cogload/status.json`). No store
key, status field or CLI flag is added or changed, so a session that still runs
the old plugin draws its old band from the same reading.

## Docs

`docs/reference.md` and the README describe the band: the example
`● Heating · 6h15 today` becomes `● Heating · active for 6h15`, the sessions
example `● Heating · 6 sessions · 6h15 today` becomes
`● Heating · 6 sessions · active for 6h15`, and the sentence "While a streak
will still start a rest, the band shows when, in place of today's total" says
instead that the band shows when, and from 60 columns the total after it.

## Definition of Done

- `claude plugin test plugin` has tests for:
  - at 80 columns with a rest ahead and `activeMin` 395, the band reads
    `● Calm · rest at 18:15 · active for 6h35`;
  - at 55 columns with the same reading, it reads `● Calm · rest at 18:15`;
  - at 60 columns, the first width that shows both, it reads the long form;
  - with no rest ahead and `activeMin` 45, it reads `● Calm · active for 45m`;
  - with a rest ahead and `activeMin` 0, it reads `● Calm · rest at 18:15`.
- The existing tests of a running rest, the active-hours hint and
  `off hours since`, which draw the band at 100 columns, pass unchanged: none
  of them shows a total.
- `no index, peak or active` still fails on `74` or `peak` at every width, and
  on `active` or `25m` under 60 columns.
- `grep -rn ' today"\| today`' plugin/` finds no band string ending in
  ` today`.
- `bun run check` passes.
- `docs/reference.md` and the README show `active for` in every band example.
