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

After this change the plugin declares one more `userConfig` field,
`activeOnWeekends`, a boolean, `true` by default. While it is `false` and active
hours are set, every local Saturday and Sunday is off from 00:00 to 24:00, as
one off period a day. A midnight the clock skips is reached at the jump, as
`activeUntil` is today. Monday to Friday stay as they are.

Without active hours the switch does nothing, and its description in `/config`
says it needs them. With hours across midnight, Saturday before dawn is off
too, though Friday's window would have run into it.

## What the person sees

The first typed prompt of each weekend day raises one toast, also a system
notification as the off-hours one is. Prompts go as usual.

```
It is the weekend. Time to stop for today. Change it in /config.
```

It shows when `offWarnedAt` is missing or earlier than the period's start, the
off-hours toast's own rule and key. So a toast on Friday at 20:00 leaves
Saturday's to come, and Saturday's covers Saturday evening too.

The band's `next` slot reads `weekend` where a weekday reads
`off hours since 18:00`; a running rest keeps the slot, as now:

```
● Heating · weekend · active for 2h10
```

`offHoursPrompts` counts weekend prompts like any other off-hours prompt.

## Data and cost

One boolean in `settings.json`, only when the person sets it, against up to 14
strings and 14 more fields in `/config` for a start and an end on each day. No
new store key, and `offWarnedAt` stays a number. A session started before the
update ignores the setting. No change to the CLI. No text is kept.

| Option for a weekend day's period | What it costs |
|---|---|
| Only the window check changes; the period starts at the last `activeUntil` | Friday evening's toast uses up Saturday's: on up to 21 of the 23 days above a prompt had already gone out after 18:00 the day before or before 09:00 that day |
| It starts at the skipped window's start, 09:00 | two toasts on one weekend day, before and after 18:00 |
| The whole weekend is one period | Friday evening's toast silences both days |
| **Each day is its own period, from midnight** | a prompt at 23:50 on Friday and one at 00:10 raise a toast each |

The count that #279 and #285 wait for runs to 2027-01-03. Setting
`activeOnWeekends` to `false` before then adds weekend daytime prompts to it, so those weeks would not
compare.

## Not in scope

- Hours for each day, and a weekend on other days than Saturday and Sunday.
- Holding prompts (#285).

## Definition of Done

- `jq -c '.userConfig.activeOnWeekends.default' plugin/.claude-plugin/plugin.json`
  prints `true` (today: `null`).
- `claude plugin validate plugin`, `claude plugin test plugin` and
  `bun run check` pass.
- `plugin/tests/register.test.ts` has tests, with `09:00`–`18:00` and
  `activeOnWeekends` `false` unless said otherwise:
  1. Saturday 11:00: the prompt goes, the toast above shows, the band reads
     `weekend` and `offHoursPrompts.typed` is 1. With `activeOnWeekends` left out:
     no toast, no off part, no count.
  2. After a toast on Friday at 20:00, Saturday 11:00 raises the weekend toast,
     Saturday 19:00 raises none, and Sunday 11:00 raises one.
  3. Friday 20:00 and Monday 07:00 show `off hours since 18:00`, and Monday
     11:00 shows no off part.
  4. A rest running on Saturday at 11:00 keeps `rest until` in the band.
  5. With both hours `off`, Saturday 11:00 raises no toast and shows no off
     part.
- README, `plugin/README.md`, `docs/reference.md` and `PRIVACY.md` name
  `activeOnWeekends` where they describe active hours.
