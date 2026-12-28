# Privacy policy

Applies to the `cogload` command line tool (npm `@drakulavich/cogload`) and the
`cognitive-load` Claude Code plugin, both published from this repository by
Anton Yakutovich. Last changed 2026-12-20; earlier versions are in this file's
git history.

## In short

Both run only on your machine. Neither has an account, a server, analytics or
telemetry, and neither sends anything over the network. The author receives no
data from you.

## What cogload reads

cogload reads Claude Code's transcripts under `~/.claude/projects` (or the
folder you pass with `--projects`) to count how you work: prompts, sessions,
decisions, output tokens, active minutes and streaks. It compares message text
against a few fixed markers, such as an interrupt, and then discards it. It
keeps, writes and prints no message text, prompt length, file path or session
title.

## What cogload writes

- `~/.claude/cogload/cache.db`: per transcript, the parsed events (a timestamp,
  a session id, an event kind, a token count), keyed by the file's device and
  inode, with its size, modification time and a hash of its last 4 KiB, and
  what reading on from there needs: the last timestamp and permission mode, and
  the random ids of the responses, questions and plans already counted. It
  stays until you delete it.
- `~/.claude/cogload/status.json`: today's load as eleven numbers and labels,
  overwritten on every `cogload status`.
- `~/.claude/cogload/rests.jsonl`: one line for each rest's start and each
  skip, with its time and the word `start` or `lift`, written by
  `cogload rest` when the plugin runs it. Nothing else is in a line, and lines
  are never removed.
- `~/.claude/cogload/focus.jsonl`: one line for each minute a Claude Code
  window had the focus, could not say, or lost it while a terminal app was in
  front, with its time, the word `in`, `unknown` or `out`, and on macOS
  whether a terminal app was in front (`front`), never which app. It is
  written by `cogload focus` when the plugin runs it, which it does only with
  `focusLog` turned on in `/config` (off by default). Nothing else is in a
  line, and lines are never removed.
- `~/Downloads/cogload-card.png`, or the path you give with `--out`, when you
  run `cogload card`. While
  it renders, a copy of the page sits in the temporary directory as a `0600`
  file and is removed when the render ends.

## What the plugin keeps

- It reads the prompts you type only to hold them during a rest and
  to find a `skip:` line.
- A held prompt's text stays in the Claude Code session's memory, never on disk,
  until the rest is lifted or the first prompt after it ends.
- Its store, a JSON file in Claude Code's plugin data, keeps when the current
  rest ends, which streak's rest was taken, when the last Fried rest began, the
  start of each rest for seven days, when the active-sessions toast last
  showed, when the off-hours toast last showed, the latest reading, which break idea comes next, which one-time
  notices it has shown, and the time and reason of each `skip:` for
  seven days. The skip reason you type is the only text it writes to disk.
  Entries older than seven days are dropped the next time it writes them.
  With active hours set, it also keeps how many prompts were sent outside
  them this week (with `activeOnWeekends` set to `false`, all of Saturday and
  Sunday too), typed and through Remote Control: two numbers, started over by
  the first such prompt of a new week.
- It runs `cogload rest` when a rest starts and when a skip lifts it, which
  writes the log above.
- It runs `cogload status` and `cogload today --json` on your machine and keeps
  the numbers they print in the session's memory, with the time of your last
  prompt, for the active-sessions warning.

## Sharing

Nothing is shared with the author or any third party. A card you create is a
file on your machine; sharing it is up to you.

## Deleting your data

Delete `~/.claude/cogload/` to remove everything cogload wrote. Uninstall the
plugin, or delete its store file under `~/.claude/plugins/store/`, to remove
what the plugin kept. Held prompts go when the session ends.

## Children

cogload and the plugin are developer tools and are not intended for people
under 18.

## Contact

Questions or concerns: open an issue at
https://github.com/drakulavich/cogload/issues.
