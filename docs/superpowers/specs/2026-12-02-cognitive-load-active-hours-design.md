# Spec: active hours, a warning and then a hold outside them

Issue: [#274](https://github.com/drakulavich/cogload/issues/274). Extends
`2026-10-04-zapara-forced-rest-design.md` (the hold and the skip) and
`2026-10-07-cognitive-load-skip-and-rest-phrases-design.md` (the skip line).

## Objective

The Syntax "Vibe Health Check" survey (3,593 answers, dataset of 2026-08-28,
[ai-health.syntax.fm](https://ai-health.syntax.fm)) found prompting past the
time you meant to stop to be the answer most tied to worse sleep: 63% of those
who overrun often or daily report a midpoint-or-greater sleep change, 23% of
those who rarely do (Spearman ρ 0.41). Among 1–2 agent users the gap holds, 57%
against 21%. cogload scores late hours after the fact; the plugin knows nothing
of the person's day, so nothing stands between them and one more prompt at
22:00. The owner asked for active hours with a start and an end, a warning when the
end comes, and then a hold. They are off until the person picks them: on the
owner's own transcripts since September, a 09:00–18:00 default would have
needed more than five skips in most weeks, so switching it on for everyone at
the update would hold most evenings.

After this change:

1. The plugin declares two `userConfig` string fields, `activeFrom` and
   `activeUntil`, each picked in `/config` from `off` and the local times
   `00:00`, `00:30`, … `23:30`, both `off` by default; the list names `09:00`
   and `18:00` as the suggested start and end in its description. A change
   reloads the plugin, so `register(on, options)` gets the new values (types
   of Claude Code 2.1.334, `Register`).
2. For 30 minutes after `activeUntil` (the wrap-up), a typed prompt goes as
   usual, and the first one shows a toast once.
3. After the wrap-up, and until `activeFrom`, a typed prompt is held: it goes
   back into the box with the way out. A `skip:` line lifts the hold for 60
   minutes and spends one of the off hours' own five skips a week.
4. The band says which of the three it is.

## Times

Inside is `from <= t < until` when `from < until`, and `t >= from || t < until`
when `from > until`, a window across midnight such as `22:00`–`06:00`. `t` is
the local clock time of `$.clock.now()`, to the minute, and every comparison
below is on the 24-hour clock modulo midnight. The list is the manifest's `options`, so Claude Code refuses any
other value before the plugin loads (Claude Code 2.1.271 or later).

| Clock, with 09:00–18:00 | State | A typed prompt |
|---|---|---|
| 09:00–17:59 | active | goes |
| 18:00–18:29 | wrap-up | goes; the first one in this wrap-up raises the toast |
| 18:30–08:59 | off | held, unless lifted |

The wrap-up is the 30 minutes after `activeUntil`, and ends at `activeFrom` if
that comes sooner (an off period of 30 minutes or less has no hold). With
`22:00`–`06:00`, the wrap-up is 06:00–06:29 and the hold 06:30–21:59. Before
`activeFrom` there is no wrap-up: the time until the start is off.

`off` in either field turns the feature off without a word. A start equal to the
end also turns it off, and shows one toast per load that does not echo the
values: `Active hours need a start and an end that differ.`

## What the person sees

Wrap-up toast, once per wrap-up: a typed prompt in the wrap-up raises it when
`offWarnedAt` is missing or earlier than this wrap-up's start (today's
`activeUntil`), and sets `offWarnedAt` to now. Every session shares the key, so
one toast covers them all, except that prompts typed in two sessions within the
same few milliseconds can both raise it, as the active-sessions warning already
allows:

```
Active hours ended at 18:00. Wrap up: from 18:30 prompts wait until 09:00. Change them in /config.
```

A held prompt, which goes back into the box (the same `drop` a rest uses for a
prompt with an attachment):

```
Off hours until 09:00. Your prompt is back in the box: to send it, add "skip: <reason>" as its last line. 3 off-hours skips left.
```

The band, in place of the `rest at` or `today` part, at every width as a rest
is shown; a running rest keeps its own part and wins:

```
● Heating · wrap up, prompts wait from 18:30
● Heating · off hours until 09:00
● Heating · off hours, lifted until 20:15
```

The `N sessions` part stays where it is. The band is still drawn only with a
reading in the last sixty minutes, as today.

## The skip

The skip line has the rest's form: first or last line, `skip:` or `override:`,
a reason of three words or more, refused with `SHORT` when shorter. The skip
handling in `prompt.submit`, which today runs only while a rest does, also runs
in off hours with no rest running. There the skip is the off hours' own:

- It sets `offLiftedUntil` as below and adds `{ at, reason }` to a
  new key, `offSkips`. It never touches `overrides`, so the rest's five, the
  `/cogload` week line and every session still on the old code see exactly
  what they see today.
- The off hours have their own five a calendar week, from Monday 00:00 local
  time. Two sessions taking the last skip in the same few milliseconds can
  both pass, as `overrides` allows today; compare-and-set for both lists is
  [#278](https://github.com/drakulavich/cogload/issues/278). With five spent the skip lifts nothing and the prompt comes back with
  `No off-hours skips left until Monday: 5 this week. Your prompt is back in the box.`
- Sent alone, the line goes to Claude with its own note:
  `The person just lifted their off hours for an hour with this skip line, and nothing else was sent. Reply with one short line saying active hours are lifted until <HH:MM>.`

The lift's end is fixed when the skip is taken: `offLiftedUntil` is the earlier
of now plus 60 minutes and the next `activeFrom` under the hours in force then.
A prompt passes on a lift when it is off hours and now is before
`offLiftedUntil`; nothing else is compared. A lift taken at 08:30 with
09:00–18:00 ends at 09:00, so changing the hours at 09:05 cannot revive it.
Changing the hours does not move a running lift's end.

When the lift ends and it is still off hours, the next typed prompt is held
again. A prompt from Remote Control (`bridge`) in off hours goes through with a
note that makes Claude begin its reply by saying it went past the active hours,
as during a rest. Answers to Claude's questions, slash commands, a running turn
and prompts from other sessions, notifications or scheduled tasks are never
held (`HELD` stays `composer` and `bridge`).

## A rest in off hours

While a rest runs, the rest decides, as today: a typed prompt is queued and
sent when the rest ends, a prompt with an attachment comes back with the rest's
text, a phone prompt carries the rest's note, and a skip line lifts the rest
from the rest's five in `overrides`. Off hours apply only when no rest runs, so
a prompt the rest queued at 20:00 is sent at the rest's end even in off hours:
the person pressed Enter on it before. A skip during the rest does not lift the
off hours: the next prompt after the rest is held, and needs its own skip.

## Data and cost

| Where | What | Size |
|---|---|---|
| `settings.json`, `pluginConfigs["cognitive-load"].options` | `activeFrom`, `activeUntil`, only when the person changes them | two strings of up to 5 characters |
| plugin store, new key `offLiftedUntil` | when the current lift ends, ms | one number |
| plugin store, new key `offWarnedAt` | when the wrap-up toast last showed, ms | one number |
| plugin store, new key `offSkips` | `{ at, reason }` per off-hours skip, this week's only | at most five entries, as `overrides` |
| plugin store, `overrides` | unchanged: rest skips only | as today |

The new keys never change type (CLAUDE.md, store keys). A session started
before the update runs the old code and neither reads nor writes them; it does
not hold off-hours prompts, which is the old behaviour. No change to
`cogload status` or the CLI. An off-hours hold keeps no text: the prompt goes
back into the box, and nothing is added to the session's `held` list, so a
skip line sent alone after it brings back only what a rest held.

## Not in scope

- Days of the week and weekends: one window for every day.
- Sending a held off-hours prompt at `activeFrom`: it waits in the box.
- A system notification (`$.ui.notify`) for the wrap-up while the terminal is
  in the background.
- Starting the hold from the terminal's idle or focus state (`session.state`,
  Claude Code 2.1.333).
- A count of off-hours prompts in `/cogload`, the card or `trend`.
- A configurable wrap-up or lift length: both fixed, 30 and 60 minutes.

## Testing strategy

`claude plugin test plugin`, `plugin/tests/register.test.ts`, with the test
runner's `userConfig` values (left out, the manifest's defaults) and `$.clock`.
Cases 2 to 14 set 09:00–18:00 unless they say otherwise. Every case fails on
main; the `off` half of 11 passes there and fails if the code ignores `off`:

1. Set to 09:00–18:00, 12:00: a typed prompt goes, no wrap-up toast, the
   band has no off-hours part; at 18:40 the same prompt is held. With no
   `userConfig` given, the 18:40 prompt goes: this pins the default `off`.
2. 18:00: the first typed prompt goes and raises the wrap-up toast; a second at
   18:10 raises none.
3. 18:15: the band reads `wrap up, prompts wait from 18:30`.
4. 18:30: a typed prompt is dropped with the held text and `5 off-hours skips left`.
5. 08:59 next day: held; 09:00: goes.
6. Set to 10:00–17:30: 17:45 is in the wrap-up, 18:00 is held. Set to
   22:00–06:00: 23:00 and 05:59 go, 06:15 is in the wrap-up, 06:30 and 12:00
   are held, 22:00 goes.
7. 20:00: `skip: finishing the release notes` sends the prompt, adds an
   `offSkips` entry and none to `overrides`, and the band reads
   `off hours, lifted until 21:00`; 21:00 holds again. Sent alone, the line goes
   with the off-hours note, not `LIFTED`.
8. A skip with two words is refused with `SHORT`; with five `offSkips` this
   week, the off-hours refusal, while `overrides` still allows a rest skip.
9. A rest running at 20:00: a typed prompt is queued as today; a skip lifts the
   rest, adds to `overrides`, and the next prompt after it is held.
10. A `bridge` prompt at 20:00 goes with the off-hours note.
11. `activeUntil` set to `off`: at 20:00 every prompt goes and no toast shows.
    `18:00`/`18:00`: every prompt goes, one toast per load with no time in it.
12. `offWarnedAt` at 18:05 yesterday: today at 18:00 the toast shows again;
    a second session at 18:10 shows none.
13. A skip at 08:30 sets `offLiftedUntil` to 09:00, not 09:30, and the band
    reads `off hours, lifted until 09:00`. Then a reload at 09:05 with
    07:00–07:30: the lift has ended, so a typed prompt is held.
14. One rest, then two off-hours skips: `/cogload` reads
    `This week: 1 rest taken, 5 skips left.`, as without them.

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
| 4 | 216 pass, 0 fail | passes, with cases 1 to 14 |
| 5 | fails here only on formatting 8 gitignored `.playwright-mcp` files; CI passes | passes in CI |

- In an interactive `claude --plugin-dir plugin`, `/config` offers the 49
  values for each field. With `activeUntil` set to the last half hour before
  now, a typed prompt raises the wrap-up toast; with it set an hour further
  back, the next one is held; with `off`, it goes.
- README, `plugin/README.md`, `docs/reference.md` and `PRIVACY.md` describe the
  default `off` and how to pick hours, the wrap-up, the hold, the 60-minute lift, how to turn it off, and
  the three store keys.

## Decided

- The lift lasts 60 minutes, not until the next `activeFrom`: each "one more
  prompt" past the end costs a skip an hour (the owner, 2026-12-02).
