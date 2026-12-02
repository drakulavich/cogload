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
22:00. The owner asked for active hours with a start and an end, 09:00 to 18:00
unless the person sets their own, a warning when the end comes, and then a hold.

After this change:

1. The plugin declares two `userConfig` string fields, `activeFrom` and
   `activeUntil`, each picked in `/config` from `off` and the local times
   `00:00`, `00:30`, … `23:30`, with defaults `09:00` and `18:00`. A change
   reloads the plugin, so `register(on, options)` gets the new values (types
   of Claude Code 2.1.334, `Register`).
2. For 30 minutes after `activeUntil` (the wrap-up), a typed prompt goes as
   usual, and the first one shows a toast once.
3. After the wrap-up, and until `activeFrom`, a typed prompt is held: it goes
   back into the box with the way out. A `skip:` line lifts the hold for 60
   minutes and spends one of the week's five skips.
4. The band says which of the three it is.

## Times

Inside is `from <= t < until`, `t` the local clock time of `$.clock.now()`, to
the minute. The list is the manifest's `options`, so Claude Code refuses any
other value before the plugin loads (Claude Code 2.1.271 or later).

| Clock, with the defaults 09:00–18:00 | State | A typed prompt |
|---|---|---|
| 09:00–17:59 | active | goes |
| 18:00–18:29 | wrap-up | goes; the first one in this wrap-up raises the toast |
| 18:30–08:59 | off | held, unless lifted |

The wrap-up is the 30 minutes after `activeUntil`. Since the start is earlier
than the end, the latest wrap-up, 23:30 to 00:00, never reaches the next start.
Before `activeFrom` there is no wrap-up: the morning is off until the start.

`off` in either field turns the feature off; so does a start that is not
earlier than the end (`18:00` and `09:00`). Both leave the plugin as it is
today, without a toast.

## What the person sees

Wrap-up toast, once per wrap-up: a typed prompt in the wrap-up raises it when
`offWarnedAt` is missing or earlier than this wrap-up's start (today's
`activeUntil`), and sets `offWarnedAt` to now. Every session shares the key, so
one toast covers them all, except that prompts typed in two sessions within the
same few milliseconds can both raise it, as the active-sessions warning already
allows. It is also how a person learns the defaults are on
after the update:

```
Active hours ended at 18:00. Wrap up: from 18:30 prompts wait until 09:00. Change them in /config.
```

A held prompt, which goes back into the box (the same `drop` a rest uses for a
prompt with an attachment):

```
Off hours until 09:00. Your prompt is back in the box: to send it, add "skip: <reason>" as its last line. 3 skips left.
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

The skip line is the one the rest takes, and the skip handling in
`prompt.submit`, which today runs only while a rest does, runs in off hours
too: first or last line, `skip:` or
`override:`, a reason of three words or more, the same refusals (`SHORT`,
`EMPTY`). In off hours it sets `offLiftedUntil` to now plus 60 minutes and
adds `{ at, reason }` to a new key, `offSkips`, not to `overrides`: `/cogload`
counts every `overrides` entry after a rest as a skipped rest, and a session on
the old code reads that list too. The week's five count both lists together.
If a rest also runs, the one skip lifts both, goes to `overrides` only, and is
counted once. A skip line sent alone goes to Claude with the
`LIFTED` note, as today.

When the lift ends and it is still off hours, the next typed prompt is held
again; a lift that runs into the active hours simply ends. A prompt from Remote
Control (`bridge`) in off hours goes through with a note that makes Claude begin
its reply by saying it went past the active hours, as during a rest. Answers to
Claude's questions, slash commands, a running turn and prompts from other
sessions, notifications or scheduled tasks are never held (`HELD` stays
`composer` and `bridge`).

## A rest in off hours

While a rest runs, the rest decides, as today: a typed prompt is queued and
sent when the rest ends, a prompt with an attachment comes back with the rest's
text, and a phone prompt carries the rest's note. Off hours apply only when no
rest runs, so a prompt the rest queued at 20:00 is sent at the rest's end even
in off hours: the person pressed Enter on it before. One skip clears the rest
and sets the 60-minute lift, counted once.

## Data and cost

| Where | What | Size |
|---|---|---|
| `settings.json`, `pluginConfigs["cognitive-load"].options` | `activeFrom`, `activeUntil`, only when the person changes them | two strings of up to 5 characters |
| plugin store, new key `offLiftedUntil` | when the current lift ends, ms | one number |
| plugin store, new key `offWarnedAt` | when the wrap-up toast last showed, ms | one number |
| plugin store, new key `offSkips` | `{ at, reason }` per off-hours skip, this week's only | as `overrides` |
| plugin store, `overrides` | rest skips only | as today |

The new keys never change type (CLAUDE.md, store keys). A session started
before the update runs the old code and neither reads nor writes them; it does
not hold off-hours prompts, which is the old behaviour. No change to
`cogload status` or the CLI. An off-hours hold keeps no text: the prompt goes
back into the box, and nothing is added to the session's `held` list, so a
skip line sent alone after it brings back only what a rest held.

## Not in scope

- Days of the week and weekends: one window for every day.
- Hours that cross midnight (`22:00`–`06:00`): a start not earlier than the end turns the feature off.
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
Cases 1 to 10 and 12 to 14 fail on main; 11 passes there and fails if the code ignores
`off` or the order of the two times:

1. No `userConfig` given, 12:00: a typed prompt goes, no wrap-up toast, the
   band has no off-hours part; at 18:40 the same prompt is held. This pins the
   defaults.
2. 18:00: the first typed prompt goes and raises the wrap-up toast; a second at
   18:10 raises none.
3. 18:15: the band reads `wrap up, prompts wait from 18:30`.
4. 18:30: a typed prompt is dropped with the held text and `5 skips left`.
5. 08:59 next day: held; 09:00: goes.
6. Set to 10:00–17:30: 17:45 is in the wrap-up, 18:00 is held.
7. 20:00: `skip: finishing the release notes` sends the prompt, adds an
   override, and the band reads `off hours, lifted until 21:00`; 21:00 holds
   again.
8. A skip with two words is refused with `SHORT`; with five spent, `EMPTY`.
9. A rest running at 20:00: a typed prompt is queued as today, and a skip
   lifts both, one override recorded.
10. A `bridge` prompt at 20:00 goes with the off-hours note.
11. `activeUntil` set to `off`, and `18:00`/`09:00`: at 20:00 every prompt goes
    and no toast shows.
12. `offWarnedAt` at 18:05 yesterday: today at 18:00 the toast shows again;
    a second session at 18:10 shows none.
13. A skip at 08:30 lifts until 09:30; at 09:30 a typed prompt goes, as the
    active hours have begun.
14. One rest, then two off-hours skips: `/cogload` reads `1 rest taken`, `2
    skipped` and `2 skips left`.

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
| 1 | `{}` | `{"activeFrom":"09:00","activeUntil":"18:00"}` |
| 2 | `{}` | `{"activeFrom":49,"activeUntil":49}` |
| 3 | passes | passes |
| 4 | 216 pass, 0 fail | passes, with cases 1 to 14 |
| 5 | fails here only on formatting 8 gitignored `.playwright-mcp` files; CI passes | passes in CI |

- In an interactive `claude --plugin-dir plugin`, `/config` offers the 49
  values for each field. With `activeUntil` set to the last half hour before
  now, a typed prompt raises the wrap-up toast; with it set an hour further
  back, the next one is held; with `off`, it goes.
- README, `plugin/README.md`, `docs/reference.md` and `PRIVACY.md` describe the
  defaults, the wrap-up, the hold, the 60-minute lift, how to turn it off, and
  the three store keys.

## Decided

- The lift lasts 60 minutes, not until the next `activeFrom`: each "one more
  prompt" past the end costs a skip an hour (the owner, 2026-12-02).
