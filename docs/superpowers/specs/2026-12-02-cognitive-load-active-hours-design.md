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
of the owner's own day, so nothing stands between them and one more prompt at
22:00. The owner asked for a start and an end of active hours, a warning when
the end comes, and then a hold.

After this change:

1. The plugin declares two `userConfig` fields, `activeFrom` and `activeUntil`,
   local times as `HH:MM`, both empty by default. They show as rows in
   `/config`; a change reloads the plugin, so `register(on, options)` gets the
   new values (types of Claude Code 2.1.334, `Register`).
2. For 30 minutes after `activeUntil` (the wrap-up), a typed prompt goes as
   usual, and the first one shows a toast once.
3. After the wrap-up, and until `activeFrom`, a typed prompt is held: it goes
   back into the box with the way out. A `skip:` line lifts the hold for 60
   minutes and spends one of the week's five skips.
4. The band says which of the three it is.

With either field empty, the plugin behaves as it does today.

## Times

`activeFrom` and `activeUntil` match `^([01]\d|2[0-3]):[0-5]\d# Spec: active hours, a warning and then a hold outside them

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
of the owner's own day, so nothing stands between them and one more prompt at
22:00. The owner asked for a start and an end of active hours, a warning when
the end comes, and then a hold.

After this change:

1. The plugin declares two `userConfig` fields, `activeFrom` and `activeUntil`,
   local times as `HH:MM`, both empty by default. They show as rows in
   `/config`; a change reloads the plugin, so `register(on, options)` gets the
   new values (types of Claude Code 2.1.334, `Register`).
2. For 30 minutes after `activeUntil` (the wrap-up), a typed prompt goes as
   usual, and the first one shows a toast once.
3. After the wrap-up, and until `activeFrom`, a typed prompt is held: it goes
   back into the box with the way out. A `skip:` line lifts the hold for 60
   minutes and spends one of the week's five skips.
4. The band says which of the three it is.

With either field empty, the plugin behaves as it does today.

## Times

, and `from`
is earlier than `until`. Inside is `from <= t < until`, `t` the local clock
time of `$.clock.now()`, to the minute.

| Clock, with 09:00–18:30 | State | A typed prompt |
|---|---|---|
| 09:00–18:29 | active | goes |
| 18:30–18:59 | wrap-up | goes; the first one in this wrap-up raises the toast |
| 19:00–08:59 | off | held, unless lifted |

The wrap-up is the 30 minutes after `activeUntil`, cut short by `activeFrom`
if that comes first. Before `activeFrom` there is no wrap-up: the morning is
off until the start.

A value that does not match, `from` not earlier than `until`, or only one field set,
turns the feature off and shows one toast per load:
`Active hours need two different HH:MM times, like 09:00 and 18:30.` It does not
echo the value (CLAUDE.md, Privacy).

## What the person sees

Wrap-up toast, once per wrap-up:

```
Active hours ended at 18:30. Wrap up: from 19:00 prompts wait until 09:00.
```

A held prompt, which goes back into the box (the same `drop` a rest uses for a
prompt with an attachment):

```
Off hours until 09:00. Your prompt is back in the box: to send it, add "skip: <reason>" as its last line. 3 skips left.
```

The band, in place of the `rest at` or `today` part, at every width as a rest
is shown; a running rest keeps its own part and wins:

```
● Heating · wrap up, prompts wait from 19:00
● Heating · off hours until 09:00
● Heating · off hours, lifted until 20:15
```

The `N sessions` part stays where it is. The band is still drawn only with a
reading in the last sixty minutes, as today.

## The skip

The skip line is the one the rest takes: first or last line, `skip:` or
`override:`, a reason of three words or more, five a calendar week, the same
`overrides` list, the same refusals (`SHORT`, `EMPTY`). In off hours it sets
`offLiftedUntil` to now plus 60 minutes. If a rest also runs, the one skip
lifts both and is counted once. A skip line sent alone goes to Claude with the
`LIFTED` note, as today.

After the lift ends, the next typed prompt is held again. A prompt from Remote
Control (`bridge`) in off hours goes through with a note that makes Claude begin
its reply by saying it went past the active hours, as during a rest. Answers to
Claude's questions, slash commands, a running turn and prompts from other
sessions, notifications or scheduled tasks are never held (`HELD` stays
`composer` and `bridge`).

## Data and cost

| Where | What | Size |
|---|---|---|
| `settings.json`, `pluginConfigs["cognitive-load"].options` | `activeFrom`, `activeUntil` | two strings of 5 characters |
| plugin store, new key `offLiftedUntil` | when the current lift ends, ms | one number |
| plugin store, new key `offWarnedAt` | when the wrap-up toast last showed, ms | one number |
| plugin store, `overrides` | one more `{ at, reason }` per skip | as today |

Both new keys are numbers and never change type (CLAUDE.md, store keys). A
session started before the update runs the old code and neither reads nor writes
them; it also does not hold off-hours prompts, which is the old behaviour. No
change to `cogload status` or the CLI. No message text is kept beyond what the
skip already keeps.

## Not in scope

- Days of the week and weekends: one window for every day.
- Hours that cross midnight (`22:00`–`06:00`): refused as not earlier.
- Sending a held off-hours prompt at `activeFrom`: it waits in the box.
- A system notification (`$.ui.notify`) for the wrap-up while the terminal is
  in the background.
- Starting the hold from the terminal's idle or focus state (`session.state`,
  Claude Code 2.1.333).
- A count of off-hours prompts in `/cogload`, the card or `trend`.
- A configurable wrap-up or lift length: both fixed, 30 and 60 minutes.

## Testing strategy

`claude plugin test plugin`, `plugin/tests/register.test.ts`, with the test
runner's `userConfig` values and `$.clock`. Each case fails on main:

1. 09:00–18:30, 12:00: a typed prompt goes, no toast, the band has no
   off-hours part.
2. 18:30: the first typed prompt goes and raises the wrap-up toast; a second at
   18:40 raises none.
3. 18:45: the band reads `wrap up, prompts wait from 19:00`.
4. 19:00: a typed prompt is dropped with the held text and `5 skips left`.
5. 08:59 next day: held; 09:00: goes.
6. 18:00–18:20: 18:45 is in the wrap-up, 18:50 is held.
7. 20:00: `skip: finishing the release notes` sends the prompt, adds an
   override, and the band reads `off hours, lifted until 21:00`; 21:00 holds
   again.
8. A skip with two words is refused with `SHORT`; with five spent, `EMPTY`.
9. A rest running at 20:00: a skip lifts both, one override recorded.
10. A `bridge` prompt at 20:00 goes with the off-hours note.
11. `activeFrom` only, `"9:00"`, and `"22:00"`/`"06:00"`: each prompt goes,
    one config toast per load, and the toast holds no value.
12. Both empty: every case above behaves as on main.

## Definition of Done

Run on main at `ec76d53`:

| Command | Today | After |
|---|---|---|
| `jq -c '.userConfig // {} \| keys' plugin/.claude-plugin/plugin.json` | `[]` | `["activeFrom","activeUntil"]` |
| `git grep -c -E 'offLiftedUntil\|offWarnedAt' -- plugin/hooks/register.ts` | no match | 2 or more |
| `claude plugin validate plugin` | passes | passes |
| `claude plugin test plugin` | 216 pass, 0 fail | passes, with cases 1 to 12 |
| `bun run check` | fails here only on formatting 8 gitignored `.playwright-mcp` files; CI passes | passes in CI |

- In an interactive `claude --plugin-dir plugin` with active hours set in
  `/config` to end a minute ago, a typed prompt raises the wrap-up toast, and
  after setting the end 31 minutes back the next one is held.
- README, `plugin/README.md`, `docs/reference.md` and `PRIVACY.md` describe the
  two fields, the wrap-up, the hold, the 60-minute lift and the two store keys.

## Open questions

- The lift lasts 60 minutes. The other choice is until the next `activeFrom`,
  so one skip buys the whole evening; 60 minutes keeps "one more prompt"
  costing a skip each hour.
