# Spec: the focus log asks macOS which app is in front

Issue: [#281](https://github.com/drakulavich/cogload/issues/281). Changes the
focus log (`2026-12-03-cogload-focus-log-design.md`).

## Objective

The focus log was meant to say, minute by minute, whether the person was at
a Claude Code terminal. On the owner's personal Mac it mostly can't:

| Day | `in` | `unknown` |
|---|---|---|
| 2026-12-04 | 502 | 893 |
| 2026-12-05 | 583 | 1217 |
| 2026-12-06 | 333 | 1043 |
| 2026-12-07 | 509 | 1200 |

Claude Code knows the focus only from the terminal's focus reports (DECSET
1004), and the engine keeps `unknown` until the first report arrives. Rex,
the owner's terminal since this week, sends a report only when focus changes
(Rex Server 1.0.0 changelog: "terminals now report focus only when it
changes"), so a session started in Rex stays `unknown` until the owner
switches panes or windows. Measured on 2026-12-08 with the screen locked: a
Claude Code session in Rex read `unknown` for 19 of 19 seconds, one in
agterm `blurred` for 19 of 19. With the screen unlocked, Rex 1.0.1 sent no
report when it left the front, and sent `out` when it came back: a Claude
Code session read `blurred` with Rex in front until the owner switched panes
([measurements](https://github.com/drakulavich/cogload/issues/281#issuecomment-7519758819)).

#281 needs one answer per minute: was the person at a terminal. Which pane
had the focus does not matter, since a streak counts the person's actions in
every session. macOS answers that for the whole machine: `lsappinfo front`
names the app in front, and with the screen locked that app is
`com.apple.loginwindow`. It took about 7 ms a call here (5 calls, 36 ms).

After this change:
1. `cogload focus in|out|unknown --at <instant>` asks
   `lsappinfo front` and `lsappinfo info -only bundleID <asn>` for the
   bundle ID of the app in front, and adds `"front": true` when it is one of
   `com.superlogical.rex`, `com.umputun.agterm`, `com.apple.Terminal`,
   `com.googlecode.iterm2` and `com.mitchellh.ghostty`, else `"front": false`.
   Where `lsappinfo` is missing or fails (Linux, a sandbox), the line has no
   `front`. The bundle ID itself is never written.
2. A line is written when `focus` is `in` or `unknown`, or when `front` is
   true: `{"at":"2026-12-03T10:00:00.000Z","focus":"out","front":true}`.
   `out` with `front` false or missing writes nothing, as a blurred minute
   does today.
3. The plugin's minute tick, still only with `focusLog` on, runs
   `focus out` for `blurred` instead of nothing, so cogload can check the
   app in front in that minute too. In Rex that is every minute after an
   app switch until the next pane change.
4. Lines written before this change keep their shape (no `front`), and the
   script on #281 reads both. After a week both signals are on the same
   minutes, and #281 says whether they agree where the engine knew the
   focus.

```mermaid
flowchart LR
  T[minute tick, focusLog on] --> E{engine focus}
  E -->|focused| I[focus in]
  E -->|blurred| O[focus out]
  E -->|unknown or none| U[focus unknown]
  I & O & U --> F{lsappinfo: terminal in front?}
  F -->|yes| W1[line, front true]
  F -->|no| N{focus is out?}
  N -->|yes| X[no line]
  N -->|no| W2[line, front false]
  F -->|lsappinfo fails| M{focus is out?}
  M -->|yes| X
  M -->|no| W3[line without front]
```

## What the log holds when the code cannot help

- **A terminal not in the list** (WezTerm, kitty, an IDE). `front` is false
  while the person works in it. The list is the terminals on the owner's two
  Macs; another one is a line in the list.
- **The terminal is in front, the person is not.** An unlocked screen with
  Rex in front and nobody at it reads as present until the screen locks. The
  lock timeout bounds the error.
- **A terminal in front that runs no Claude Code**, or a Claude Code session
  in another Rex window. Present, which is what a streak means: the person is
  at a terminal.
- **Several sessions.** Each writes its own line for the same minute, as
  today; the #281 script counts a minute once.

## Data and cost

On 2026-12-08 the log held 6653 lines, 336 KB, after five days; from
2026-12-04 to 2026-12-07 it grew by 1570 lines a day on average. Lines grow
from 47 to 52 bytes to 60 to 66. The only new lines are minutes when a terminal
is in front and the engine said `blurred`, which today write nothing; each
session adds at most one a minute. At most twice today's count, that is about
200 KB a day (estimate; the first day's count replaces it).
Each tick that ran `cogload` runs two `lsappinfo` calls more, about 7 ms
each; a blurred tick now starts `cogload` too, about 20 ms.

## Commands and code

- `src/lib/rests/restlog.io.ts`: `Focus` gains `out`; `appendFocus` takes
  the `front` value and skips `out` without a terminal in front.
- A new `src/lib/rests/front.io.ts`: runs the two `lsappinfo` calls, returns
  `true`, `false` or `null`, and holds the bundle ID list.
- `src/cli/args.ts`: `focus` takes `in`, `out` or `unknown`; the usage line
  becomes `cogload focus in|out|unknown --at <instant>`.
- `plugin/hooks/register.ts`: `logFocus` runs `focus out` for `blurred`.
- `PRIVACY.md` and README "Privacy": the focus log also notes whether a
  terminal app was in front, never which app.

## Definition of Done

- `HOME=$(mktemp -d) bun src/cli/index.ts focus out --at 2026-12-03T10:00:00Z`
  exits 0. Today it exits 2 with `focus takes in or unknown`.
- `tests/cli/focus-cli.test.ts`, through the CLI with a stub `lsappinfo` first
  on `PATH` that prints a fixed `bundleID="…"`: Rex in front writes
  `{"at":"2026-12-03T10:00:00.000Z","focus":"out","front":true}`;
  `com.apple.loginwindow` in front writes nothing for `focus out` and
  `"front":false` for `focus in`; a `lsappinfo` that exits 1 writes the
  `focus in` line without `front` and nothing for `focus out`. No line holds a
  bundle ID.
- `claude plugin test plugin`, argv compared whole: with `focusLog: true` a
  tick at `blurred` runs `["cogload", "focus", "out", "--at", …]`; `focused`
  and `unknown` keep their calls.
- `bun run check` passes.
- After release, on the personal Mac: a day of work in Rex leaves lines with
  `"front":true`; that day's count of minutes with `front` true and with
  `focus` `in` goes on #281.
