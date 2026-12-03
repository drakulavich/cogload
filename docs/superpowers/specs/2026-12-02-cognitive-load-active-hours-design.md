# Spec: active hours, a warning outside them

Issue: [#274](https://github.com/drakulavich/cogload/issues/274). Extends
`2026-10-03-zapara-cognitive-load-plugin-design.md` (the band) and
`2026-11-24-cogload-active-sessions-warning-design.md` (a toast once per
period, shared by every session).

## Objective

The Syntax "Vibe Health Check" survey (3,593 answers, dataset of 2026-08-28,
[ai-health.syntax.fm](https://ai-health.syntax.fm)) found prompting past the
time you meant to stop to be the answer most tied to worse sleep: 63% of those
who overrun often or daily report a midpoint-or-greater sleep change, 23% of
those who rarely do (Spearman ρ 0.41). cogload scores late hours after the
fact; the plugin knows nothing of the person's own day.

This version only tells the person when their day has ended. A hold was
designed first and cut: on the owner's transcripts since September it would
have needed more than five skips in most weeks, and seven review rounds kept
finding new ways the hold met rests, skips and changed hours. Whether a hold is
worth it is decided after some weeks of this warning.

After this change:

1. The plugin declares two `userConfig` string fields, `activeFrom` and
   `activeUntil`, each set in `/config` to `off` or a local time as `HH:MM`,
   `00:00` to `23:59`, both `off` by default; the descriptions suggest `09:00`
   and `18:00`. A change reloads the plugin, so `register(on, options)` gets
   the new values (types of Claude Code 2.1.334, `Register`). The manifest
   declares no `options`: a list of 49 half hours printed every value in the
   `/config` usage text, so the plugin checks the value itself (below).
2. Outside the active hours, the first prompt typed in each off period raises
   one toast, and the band says the day is over. Prompts go as usual.

## Times

`t` is the local clock time of `$.clock.now()`, to the minute. Inside is
`from <= t < until` when `from < until`, and `t >= from || t < until` when
`from > until`, a window across midnight such as `22:00`–`06:00`. Everything
else is off.

`off` in both fields turns the feature off. A start equal to the end leaves no
off hours, so nothing ever shows; that needs no toast, since nothing is held.

A time in one field and `off` in the other is a mistake, not a way to turn the
feature off: the explore session on 0.21.0 found it silently did nothing. The
plugin says what is missing instead. At the first draw of the band after the
plugin loads, which follows a session start and every change in `/config`, one
toast in that session:

```
Active hours need an end too. Pick it in /config.
```

(`a start` for a missing start), and while it stays so, the band shows
`active hours need an end` (or `a start`) in place of the `rest at` or `today`
part, at every width; a running rest keeps its own part. Nothing else changes:
no off hours, no `offWarnedAt`, no store key.

A value that is neither `off` nor `HH:MM` in range (`9:00`, `24:00`, `6pm`)
is the same kind of mistake and goes the same way, with
`Active hours need a start like 09:00. Fix it in /config.` (or
`an end like 18:00`) and the band part `active hours need a start like 09:00`.
A bad start is named before a bad end, and either before a missing bound. The
toast does not quote the value.

An off period starts at the latest `activeUntil` at or before now, on the local
clock (an `activeUntil` the clock skips on a spring-forward night is reached
at the jump): with `09:00`–`18:00`, the period that holds 20:00 or 07:00 the next
morning started at 18:00 that evening.

## What the person sees

The first typed prompt (`composer`) in an off period raises, in that session:

```
Active hours ended at 18:00. Time to stop for today. Change them in /config.
```

It shows when the store key `offWarnedAt` is missing or earlier than the
current off period's start, and sets `offWarnedAt` to now. Every session shares
the key, so one toast covers them all, except that prompts typed in two
sessions within the same few milliseconds can both raise it, as the
active-sessions warning already allows. A change of hours that moves the
current off period's start past `offWarnedAt` warns again; one that keeps it
does not. Prompts from the phone, answers, slash commands and prompts from other
sessions raise nothing, as with the active-sessions warning.

The band, with no rest running and outside the active hours, shows the off
period's start in place of the `rest at` or `today` part, at every width:

```
● Heating · off hours since 18:00
```

A running rest keeps its own part. The `N sessions` part stays where it is. The
band is still drawn only with a reading in the last sixty minutes, as today.

## Data and cost

| Where | What | Size |
|---|---|---|
| `settings.json`, `pluginConfigs["cognitive-load"].options` | `activeFrom`, `activeUntil`, only when the person sets them | two strings of up to 5 characters |
| plugin store, new key `offWarnedAt` | when the off-hours toast last showed, ms | one number |

The key is a number and stays one (CLAUDE.md, store keys). A session started
before the update runs the old code and neither reads nor writes it. No change
to `cogload status` or the CLI. No text is kept.

## Not in scope

- Holding prompts outside the active hours, with skips and lifts: a later spec,
  once the warning has run for some weeks.
- Days of the week and weekends: one window for every day.
- A system notification (`$.ui.notify`) while the terminal is in the background.
- A count of off-hours prompts in `/cogload`, the card or `trend`.

## Testing strategy

`claude plugin test plugin`, `plugin/tests/register.test.ts`, with the test
runner's `userConfig` values (left out, the manifest's defaults) and `$.clock`.
Cases 2 to 7 set `09:00`–`18:00` unless they say otherwise. Every case fails on
main except the default half of 1, which fails if the default is not `off`:

1. No `userConfig` given: at 20:00 a typed prompt goes and no toast shows, and
   the band has no off-hours part. Set to `09:00`–`18:00`, the same prompt goes
   and raises the toast.
2. 12:00: no toast, no off-hours part. 18:00: the prompt goes, the toast shows
   and the band reads `off hours since 18:00`; a second prompt at 18:10 and one
   at 07:00 the next morning raise none.
3. `offWarnedAt` at 18:05 yesterday: today at 18:00 the toast shows again.
4. A second session at 18:10, after the first session's toast at 18:00: no
   toast.
5. Set to `22:00`–`06:00`: 23:00 and 05:59 raise nothing, 06:00 raises the
   toast and the band reads `off hours since 06:00`, 21:59 raises none.
6. A `bridge` prompt and a `/cogload` at 20:00 raise no toast; the next typed
   prompt does.
7. A toast at 20:00, then a reload with the end moved to 20:30: at 20:40 the
   off period starts at 20:30, after the toast, so the toast shows again. With
   the end moved to 19:00 instead, the period starts at 19:00, before the
   toast, so none shows.
8. At 20:00, `18:00`/`18:00`: no toast and no off-hours part; `18:00`/`19:00` at
   the same time: the toast and `off hours since 19:00`.

## Definition of Done

Run on main at `ec76d53`:

```
1. jq -c '.userConfig // {} | map_values(.default)' plugin/.claude-plugin/plugin.json
2. jq -c '.userConfig // {} | map_values(.options | length)' plugin/.claude-plugin/plugin.json
3. claude plugin validate plugin
4. claude plugin test plugin
5. bun run check
```

| # | Today | After |
|---|---|---|
| 1 | `{}` | `{"activeFrom":"off","activeUntil":"off"}` |
| 2 | `{}` | `{"activeFrom":49,"activeUntil":49}` |
| 3 | passes | passes |
| 4 | 216 pass, 0 fail | passes, with cases 1 to 8 |
| 5 | fails here only on formatting 8 gitignored `.playwright-mcp` files; CI passes | passes in CI |

- In an interactive `claude --plugin-dir plugin`, `/config` offers the 49
  values for each field. With `activeUntil` set to the half hour at or before
  now and `activeFrom` to the half hour after that, now is off at any hour; a
  typed prompt raises the toast and the band reads `off hours since`;
  with `off`, neither shows.
- README, `plugin/README.md`, `docs/reference.md` and `PRIVACY.md` describe the
  two fields and their default `off`, the toast, the band part and the store
  key.
