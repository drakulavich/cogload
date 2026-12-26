# cognitive-load

Wellbeing for Claude Code. It shows how hot this hour runs above the prompt, and after 40 minutes without a break it holds your prompts for ten
minutes so you take one.

Works in Claude Code only. It needs the free
[cogload](https://github.com/drakulavich/cogload) command line tool, which you
install yourself; the plugin never installs anything.

## Install

```
bun add -g @drakulavich/cogload
/plugin marketplace add drakulavich/cogload
/plugin install cognitive-load@cogload
```

cogload 0.19.0 or newer, with [Bun](https://bun.sh) on the machine. The rests
log and the decisions warning need cogload 0.22.0, the focus log 0.23.0.

## Use it

- **The band.** A dot in the level's colour (Calm, Warming, Heating, Fried),
  the sessions active in the last thirty minutes when there are four or more,
  the streak, and when a rest is due or how long it has left.
- **`/cogload`.** Names what drives the last sixty minutes in counts, and the
  week's rests taken, the queued prompts sent when a rest ended, the skips and
  the skips left.
- **The rest.** After a 40-minute streak, or once an hour when the hour reads
  Fried, the prompts you type are held for ten minutes, each with a short idea
  for the break. A held prompt stays in the box, and when the rest ends the
  plugin sends the box as it reads then: edit it or delete it meanwhile. Text
  typed without Enter stays a draft, and a prompt with an image or a file
  attached is not sent. A rest's start also raises a system notification, so
  you see it with the terminal in the background.
- **Active sessions.** When a prompt you type makes four or more sessions you
  acted in within thirty minutes, new or resumed, a toast says so and how many
  others had a single action. The prompt goes as usual. The toast comes back
  after 20 minutes at five or more sessions and after an hour at four. A prompt from your phone and cogload
  older than 0.19.0 give no warning.
- **Decisions.** When a reading counts 12 or more decisions in the last sixty
  minutes (interrupts, rejects, answered questions, plans and mode switches)
  within three minutes of a prompt you type, a toast says
  `12 decisions this hour. Batch the questions, or let one agent wait.`
  It shows at most once an hour across all sessions. cogload older than
  0.22.0 gives no such toast.
- **Active hours.** Off until you set a start and an end in `/config`, each
  `off` or a local time as `HH:MM`:
  `/config cognitive-load.activeFrom=09:00 cognitive-load.activeUntil=18:00`.
  The end may be earlier than the start for hours across midnight.
  Outside them, the first prompt you type shows
  `Active hours ended at 18:00. Time to stop for today. Change them in /config.`
  once, as a toast and a system notification, and the band reads `off hours since 18:00`. The prompt goes as usual.
  With only a start or only an end set, or a value that is not `HH:MM`, a
  toast and the band say which one to fix.
  With `activeOnWeekends` set to `false`, Saturday and Sunday are off all day: the first
  prompt you type on each shows
  `It is the weekend. Time to stop for today. Change it in /config.`, and the band reads `weekend`.
- **Going on anyway.** Add `skip: <reason>` (three words or more) as the first
  or last line of a prompt. Sent on its own, it lifts the rest and brings the
  held prompts back into the box. You get five skips a calendar week, from
  Monday 00:00 local time; during a rest the band shows how many are left, and
  with none left a skip gets `The powerbank is empty until Monday: 5 skips
  this week.` and the rest runs out on its own.
- **From your phone.** A prompt sent through Remote Control is not held; it
  carries a visible note, and Claude's reply begins by saying it went past the
  rest.

## What it runs and keeps

- It runs `cogload status` when a session starts, after each turn but a
  subagent's, and every minute; ten minutes after you last did something it slows to
  about every four minutes, and with an hour of no activity and no turn running it stops until
  you or an agent act. It runs `cogload today --json` for `/cogload`. When a rest starts and
  when a skip lifts it, it runs `cogload rest`, which appends the time and
  `start` or `lift` to `~/.claude/cogload/rests.jsonl` for `cogload trend`;
  it does not wait for that run. It looks for `cogload` on
  Claude Code's `PATH`, then in `~/.bun/bin`.
- cogload reads Claude Code's transcripts under `~/.claude/projects` on your
  machine and turns them into counts: prompts, sessions, decisions, tokens,
  minutes. It keeps, writes and prints no message text, prompt length, file path
  or session title.
- Nothing is sent over the network, by the plugin or by cogload.
- The plugin reads the prompts you type only to hold them during a rest
  and to find a `skip:` line. It reads the box once, when a rest you pressed Enter in
  ends, to send it. While a rest lasts, the held prompts' text stays in the
  session's memory, never on disk, until the rest is lifted or the first prompt
  after it ends.
- Its store, a JSON file under Claude Code's configuration directory, keeps
  when the current rest ends, which streak's rest was taken, when the last
  Fried rest began, the start of each rest for seven days, when the
  active-sessions toast, the decisions toast and the off-hours toast last showed, the latest reading, which break idea comes next, which one-time notices it has shown, and the time and
  reason of each skip this calendar week. The skip reason is the only text it
  writes to disk.

## Programs, hooks and what leaves the plugin

- **Programs.** It runs four commands, all from the cogload you installed:
  `cogload status`, `cogload today --json`, `cogload rest` when a rest
  starts or a skip lifts one, and, only with `focusLog` on in `/config`,
  `cogload focus` once a minute while a Claude Code window has the focus or
  cannot say. The program is `cogload` on
  Claude Code's `PATH`, or `~/.bun/bin/cogload` when the `PATH` has none,
  which is why the command is not one fixed string. It runs nothing else.
- **Hooks.** `session.start` and `turn.complete`, except a subagent's, refresh the reading;
  `ui.render` draws the band above the prompt; `command.run` answers only
  `/cogload`; it, `session.append` for the row of a command, `classic.Interrupt`, and
  `classic.PostToolUse` for a question or a plan also note the time you did something, so that
  `cogload` runs less while you are away, and read none of the text; `prompt.submit` sees the prompts you type or send from your
  phone, to hold them during a rest, note when you sent one for the
  active-sessions and decisions warnings, find a `skip:` line and add the notes
  below. Prompts from other plugins, notifications or scheduled tasks pass
  untouched.
- **What leaves it.** Nothing goes over the network. The only text it adds to
  your conversation with Claude is a visible note on a phone prompt during a
  rest, saying it went past the rest, a note on a `skip:` sent alone,
  asking Claude to say in one line that the rest is lifted, and the box you
  queued during a rest, sent when it ends as a message from the plugin. Everything else
  stays on your screen: the band, toasts and `/cogload`'s answer.

[How the numbers are made](https://github.com/drakulavich/cogload/blob/main/docs/how-the-numbers-are-made.md)
explains the score. [Privacy policy](https://github.com/drakulavich/cogload/blob/main/PRIVACY.md). MIT licensed. The icon is 🤯 from [Noto Emoji](https://github.com/googlefonts/noto-emoji), under the [Apache License 2.0](https://github.com/googlefonts/noto-emoji/blob/main/LICENSE).
