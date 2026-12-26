# Spec: cognitive-load refreshes every minute

Extends `2026-10-04-zapara-forced-rest-design.md` and the plugin spec it
extends; everything not mentioned here stays as they say. Tracks
[#109](https://github.com/drakulavich/cogload/issues/109).

## Objective

The plugin reads `cogload status` only when a session starts and after a
turn. The streak keeps growing while the author reads a long answer or
thinks, so a rest due at the 40th minute starts at the next turn's end,
which can be many minutes later. The band also says `rest until 10:27` with
no sense of how long is left, and keeps saying it after 10:27 until the next
turn.

With a one-minute timer:

1. Every 60 seconds each session takes a fresh reading: the last one any
   session of the plugin got, when its `asOf` is under 60 seconds old, else a
   new `cogload status` run. Usually that is one run a minute however many
   sessions are open, as with pult; sessions whose ticks fall within one run
   may each run, never more than one a minute each. A reading that is due
   for a rest starts it then, with the same toast as after a turn.
   While nobody is there the reading is kept longer:
   [Away](#away-amended-2026-12-26).
2. During a rest the band reads `▓ Heating 68 · rest until 10:27 (7 min)`,
   the minutes left rounded up, and the count goes down once a minute.
3. Within a minute after the rest ends, the band drops `rest until` and goes
   back to the normal line.

Nothing else changes: the trigger, the hold, the override and `/overrides`
behave as `2026-10-04-zapara-forced-rest-design.md` says.

### How

- Every reading that decodes, from any session, is also written to `$.store`
  as `reading`, beside `restUntil`.
- `session.start` starts `$.clock.every(60_000, tick)` after its first
  refresh. `tick` uses the stored `reading` when `now - asOf` is under 60
  seconds, the way pult judges its file by `asOf`; otherwise it runs
  `cogload status` as a turn does. Turns and `session.start` always run it.
  The timer lives until the module reloads; a reload fires `session.start`
  again, which starts a new one.
- Each reading a tick takes is written to `$.state`, so the band redraws
  once a minute. The band computes the minutes left from `$.clock` when it
  draws. No `$.ui.invalidate`, no second timer.
- A run that fails keeps the last reading and logs as the MVP does; the band
  then redraws at the next good run.
- Runs from the timer and from a turn may overlap; the MVP already keeps the
  run that finishes last.

Cost: usually one `cogload status` a minute across all sessions, at most one
a minute per session when their ticks coincide (`$.store` has no
compare-and-set to claim a run), plus one per turn. A run took 107 ms warm and 399 ms with a transcript being written
(2026-10-04, 490 transcripts, `--verbose`). The stored reading is shared only
by sessions of the plugin; `~/.claude/cogload/status.json` is not read, so a
stub `cogload` in the user scenarios does not race the real one.

### Away (amended 2026-12-26)

A session left open all night ran `cogload status` every one to two minutes
for nobody: 457 runs over the longest real gap, 15.2 hours. With nobody
there only the agent's own output, and time, move the reading.

A stored reading is **away** when `streakMin` is 0, its level is not Fried,
and the person did nothing in this session since `restMin` (10) minutes before
its `asOf`. The ten minutes are the streak's own gap: `streakMin` rounds, so it
is still 0 in the first half minute after an act. The time of the last act is
kept in the session's memory; the store gets no new key.

An act is what cogload counts as presence, as far as an event shows it to the
plugin (seen in Claude Code 2.1.358):

| The person | Event | Told from a plugin's or an agent's by |
|---|---|---|
| sends a prompt, also through Remote Control | `prompt.submit` | origin `composer` or `bridge` |
| runs a slash command: built-in, a plugin's, a skill | `command.run`; a skill raises `prompt.submit` too | the same origins; a plugin's run is `plugin`, an agent's skill is a tool call |
| runs a `!` shell command | `session.append`, door `command` | origin `unclassified`; the row of a command a plugin runs is `plugin` |
| interrupts a turn, or rejects a tool call and so ends the turn | `classic.Interrupt` | source `user` |
| answers a question or a plan | `classic.PostToolUse` of `AskUserQuestion` or `ExitPlanMode` | only a person answers these |
| rejects a tool call with a note, and the turn goes on | none | - |

The plugin reads none of their text. An act cogload does not count, such as
`/status`, which leaves no prompt in the transcript, costs a run a minute for
ten minutes.

| Stored reading | Minute tick | End of a turn |
|---|---|---|
| none, or not away | as above: reused under 60 s, else a run | a run |
| away, with an index | reused while `now - asOf` is under 3.5 minutes, else a run | the same |
| away, index `null`, a turn running here | as not away | - |
| away, index `null`, no turn running | reused at any age: no run | a run |

A reused reading is taken as any other: it redraws the band, so a rest's
countdown and the off-hours text still move each minute. A session's start
always runs. 3.5 minutes leaves a second tick before the reading is five
minutes old, so one failed run does not blank the band. An index of `null`
draws no band, and stays `null` until someone or some agent acts.

| Input | Expected |
|---|---|
| Streak 0, index 20, nobody acts; ticks at 1, 2, 3, 4 min | One run, at 4 min |
| The same, and the run at 4 min fails | The band stays; a run at 5 min |
| Streak 0, index `null`, no turn; an hour of ticks | No run |
| The same reading, from yesterday | No run, no band |
| Streak 0, index `null`, and a turn that ends two minutes after the reading | A run at its end |
| Streak 0, index 20, two minutes old, and a turn ends that nobody here started | No run |
| The first act in an hour, any with an event above, then a tick | A run at that tick |
| A command a plugin runs, a turn a program stops, an agent's tool call, then a tick | No run |
| That run came 10 s after the act and says streak 0; the next tick | A run |
| Streak 0, Fried, a minute old | A run: Fried starts a rest, and an old reading must not start one the load no longer calls for |
| Streak 3, nobody acts here | A run a minute, as before |
| Another session stores a reading with a streak | The next tick takes it, and the away rule is off |

What comes later than it did, and by how much:

- The other open sessions learn of a first act from the session it was
  done in, one tick later than from a run of their own.
- A tool call rejected with a note has no event of its own: after ten minutes
  away it shows at the next run, up to four ticks later. A streak's rest is not later for it: `restAt` comes from the
  transcript, and a streak above 0 is read each minute.
- With nobody there, an agent's output alone that lifts the index to Fried
  starts that rest up to four ticks later.
- With no index and no turn, an open session sees work done only in sessions
  without the plugin when the person acts in it, or a turn ends in it.
- `~/.claude/cogload/status.json` is written by these runs, so it ages with
  them. Its readers judge `asOf` and start a run of their own.
- When `cogload` fails while nobody is there, the band goes at the fifth or
  sixth tick after the last good reading, as before, but only two or three runs
  were tried by then, not five.

## Tech Stack

Claude Code 2.1.289 plugin of function hooks, plain TypeScript, as in the
plugin today. New engine noun: `$.clock.every`; `$.store` gains `reading`.

## Commands

```
claude plugin validate plugin
claude plugin test plugin
bun run check
claude --plugin-dir plugin --debug-file /tmp/cl/debug.log   # user scenarios, in tmux
```

## Project Structure

```
plugin/hooks/register.ts        the timer in session.start; minutes left in the band
plugin/tests/register.test.ts   cases below
plugin/.claude-plugin/plugin.json   0.2.0 → 0.3.0
README.md, CHANGELOG.md
```

No file under `src/` or `tests/` changes.

## Code Style

As `plugin/hooks/register.ts` today. No new comments: the timer's lifetime
fails loudly in the user scenarios if it is wrong.

## Testing Strategy

Unit, `claude plugin test plugin` with `mock.clock`; each case red before its
code:

1. A first reading with `streakMin` 39 and a timer reading a minute later with
   40 starts a rest without any turn: a typed prompt is dropped and one toast
   was shown.
2. During a rest the band reads `rest until HH:MM (10 min)` at its start and
   `(7 min)` three minutes and a timer run later.
3. A timer run after the rest ends draws the normal line, without
   `rest until`.
4. A tick whose stored `reading` is 30 seconds old does not run
   `cogload status`; one older than a minute does; with none stored, it runs.
5. Each row of the second table under Away.

User scenarios, tmux, `--plugin-dir plugin`, the stub `cogload` from #107 that
derives `streakMin` from a fixed start:

| # | Setup | Action | Expected on screen |
|---|---|---|---|
| 1 | Stub: Heating, streak 39 minutes | Start, send nothing for two minutes | The toast and `rest until HH:MM (10 min)` appear without a prompt |
| 2 | After 1 | Wait until the rest ends, plus a minute | The band shows the normal line |

## Boundaries

- Always: `claude plugin test plugin` and `bun run check` before each commit.
- Ask first: a period other than 60 s, a timer anywhere but `session.start`,
  reading `~/.claude/cogload/status.json`.
- Never: more than one timer per session.

## Success Criteria

- `claude plugin validate plugin` passes; `claude plugin test plugin` passes
  every existing case and 1 to 4, each failing when its behaviour is removed.
- `bun run check` passes; `git diff origin/main -- src tests` is empty.
- User scenarios 1 and 2 pass, with captured screens in the implementation PR.
- README "Inside Claude Code" says the band refreshes every minute and counts
  down a rest; CHANGELOG `## [Unreleased]` / `### Changed` has one entry.

## Open Questions

- None.
