# Spec: weekends off

Issue: [#282](https://github.com/drakulavich/cogload/issues/282). Extends
`2026-12-02-cognitive-load-active-hours-design.md` (the toast and the band)
and `2026-12-03-cognitive-load-off-hours-count-design.md` (the count).

Consult: c-1dc345a5df7b

## Objective

Active hours are one window for every day, so a Saturday at 11:00 counts as a
working hour. On the owner's home Mac, 2026-09-22 to 2026-12-20, with hours
taken as 09:00 to 18:00, 23 weekend days had prompts inside those hours, 1270
of 15273 prompts. The plugin says nothing on them.

After this change:

1. The plugin declares one more `userConfig` field, `weekendsOff`, a boolean,
   `false` by default. While it is `false` nothing changes.
2. While it is `true`, Saturday and Sunday are off all day. The first typed
   prompt of each such day raises one toast, and the band says `weekend`.
   Prompts go as usual.
3. It works with or without active hours. Without them, weekdays have no off
   hours, as now.

## Times

Times are local. Each moment belongs to one day. With hours across midnight,
a day runs from `activeUntil` to the next `activeUntil`, so the window belongs
to the day it starts on; otherwise, and without active hours, a day is the
calendar day.

A moment that belongs to a Saturday or a Sunday is off, and its off period
starts where that day starts. Every other moment is as it is now. A start the
clock skips is reached at the jump, as `activeUntil` is today.

With `22:00`–`06:00`:

| Moment | Belongs to | Reads |
|---|---|---|
| Saturday 05:00 | Friday | active |
| Saturday 07:00 to Sunday 05:59 | Saturday | `weekend`, since Saturday 06:00 |
| Sunday 06:00 to Monday 05:59 | Sunday | `weekend`, since Sunday 06:00 |
| Monday 07:00 | Monday | `off hours since 06:00` |

```mermaid
flowchart TD
  N[now] --> W{weekendsOff, and now belongs to Saturday or Sunday?}
  W -- no --> A[active hours, as today]
  W -- yes --> O[off since the start of that day]
```

## What the person sees

The toast, also a system notification as the off-hours one is:

```
It is the weekend. Time to stop for today. Change it in /config.
```

It follows the same rule and the same key as the off-hours toast: it shows when
`offWarnedAt` is missing or earlier than the period's start. So a toast on
Friday at 20:00 leaves Saturday's to come, Saturday's covers Saturday evening
too, and Sunday has its own. With `09:00`–`18:00`, a prompt on Monday at 00:30
belongs to Monday, in the ordinary off period since Sunday 18:00, and can raise
the off-hours toast.

The band's `next` slot reads `weekend` where a weekday reads
`off hours since 18:00`. A running rest keeps the slot, as now.

```
● Heating · weekend · active for 2h10
```

`offHoursPrompts` counts weekend prompts like any other off-hours prompt, and
`/cogload` prints its `After hours this week` line when active hours or
`weekendsOff` are set. A week with no such prompt still prints no line.

## Data and cost

| Option for the setting | Kept in `settings.json` |
|---|---|
| **`weekendsOff`** | one boolean, only when the person sets it |
| A start and an end for each day | up to 14 strings, and 14 more fields in `/config` |

| Option for a weekend day's period | What it costs |
|---|---|
| Only the window check changes; the period starts at the last `activeUntil` | Friday evening's toast uses up Saturday's: on up to 21 of the 23 days above a prompt had already gone out after 18:00 the day before or before 09:00 that day |
| It starts at the skipped window's start, 09:00 | two toasts on one weekend day, before and after 18:00 |
| The whole weekend is one period | Friday evening's toast silences both days |
| **Each day is its own period, from where it starts (see Times)** | with `09:00`–`18:00`, a prompt at 23:50 on Friday and one at 00:10 raise a toast each |

No new store key, and `offWarnedAt` stays a number. A session started before
the update ignores the setting. No change to the CLI. No text is kept.

The count that #279 and #285 wait for runs to 2027-01-03. Turning `weekendsOff`
on before then adds weekend daytime prompts to it, so those weeks would not
compare.

## Not in scope

- Hours for each day, and a weekend on other days than Saturday and Sunday.
- Holding prompts (#285).

## Definition of Done

- `jq -c '.userConfig.weekendsOff.default' plugin/.claude-plugin/plugin.json`
  prints `false` (today: `null`).
- `claude plugin validate plugin`, `claude plugin test plugin` and
  `bun run check` pass.
- `plugin/tests/register.test.ts` has tests, with `09:00`–`18:00` and
  `weekendsOff` `true` unless said otherwise:
  1. Saturday 11:00: the prompt goes, the toast above shows and the band reads
     `weekend`, and `offHoursPrompts.typed` grows by one. With `weekendsOff` left out: no toast, no off part, no count.
  2. A toast on Friday at 20:00, then Saturday 11:00 raises the weekend toast,
     Saturday 19:00 raises none, and Sunday 11:00 raises one.
  3. Friday 20:00 and Monday 07:00 show `off hours since 18:00`; Monday 11:00
     shows no off part and raises no toast.
  4. `22:00`–`06:00`: Saturday 05:00 is active; Saturday 07:00 raises the
     weekend toast; Saturday 23:00 and Sunday 05:00 show `weekend` and raise
     none; Monday 05:00 shows `weekend`; Monday 07:00 shows
     `off hours since 06:00`.
  5. Both hours `off`: Saturday 11:00 raises the toast and adds one to
     `offHoursPrompts.typed`, `/cogload` prints the `After hours this week`
     line, and Friday 23:00 does none of the three.
  6. A rest running on Saturday at 11:00 keeps `rest until` in the band.
- README, `plugin/README.md`, `docs/reference.md` and `PRIVACY.md` name
  `weekendsOff` wherever they describe active hours.
