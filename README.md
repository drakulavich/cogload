<h1 align="center">cogload</h1>

<p align="center">
  <a href="https://opensource.org/licenses/MIT"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT"></a>
  <a href="https://bun.sh"><img src="https://img.shields.io/badge/runtime-Bun-f9f1e1?logo=bun" alt="Bun"></a>
  <a href="https://www.npmjs.com/package/@drakulavich/cogload"><img src="https://img.shields.io/npm/v/@drakulavich/cogload?logo=npm&color=cb3837" alt="npm"></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/drakulavich/cogload"><img src="https://api.scorecard.dev/projects/github.com/drakulavich/cogload/badge" alt="OpenSSF Scorecard"></a>
  <a href="https://flakiness.io/Laputa/cogload"><img src="https://img.shields.io/endpoint?url=https%3A%2F%2Fflakiness.io%2Fapi%2Fbadge%3Finput%3D%257B%2522badgeToken%2522%253A%2522badge-70WZPK8WXlB7YZZyvHjCiX%2522%257D" alt="Tests"></a>
</p>

<p align="center"><b>Wellbeing for Claude Code.</b> The Claude apps have break reminders, quiet hours and a monthly recap under Settings › Wellbeing. cogload brings them to Claude Code and adds a score: it reads the transcripts Claude Code already writes on your machine and scores every hour 0–100 from parallel sessions, prompt pace, agent supervision, model output, streak length and late-night work. Nothing leaves the machine, no message text is kept.</p>

<p align="center">
  <a href="https://github.com/drakulavich/cogload/blob/main/assets/promo.mp4"><img src="https://raw.githubusercontent.com/drakulavich/cogload/main/assets/promo.webp" alt="cogload in 20 seconds: prompts pile up from 09:05 to 14:40, the week appears as an hour-by-hour heatmap with a peak of 87, a ten-minute rest holds the next prompt and then sends it, and the four card characters ask which one you are" width="800"></a>
</p>

| In the Claude apps' [Wellbeing settings](https://support.claude.com/en/articles/15672868-set-break-reminders-and-quiet-hours) | In cogload for Claude Code |
|---|---|
| A break reminder after a set time with Claude in a day, which you can snooze or dismiss | A ten-minute rest after 40 minutes without a break, or in a Fried hour. Prompts you send wait in the box until it ends; a `skip:` with a reason lifts it, five times a week |
| Quiet hours: a reminder when you open Claude during them | Active hours: a toast on the first prompt after them, and a count of the week's prompts sent after hours, Remote Control included |
| A monthly recap: topics, the busiest day and hour | `cogload card` for the last two weeks, `cogload trend` for four, and an hour-by-hour grid |
| | A toast when four or more sessions run within 30 minutes, or 12 decisions pile up in an hour, and the hour's level above the prompt |

cogload is an independent project, not made by Anthropic.

In the Syntax [Vibe Health Check](https://ai-health.syntax.fm) survey of developers who use AI heavily (3,593 answers, July 31 to August 28, 2026), 52% keep prompting past the point they meant to stop often or daily, and 71% feel pressure to produce more often or daily. Sleep changed for 63% of those who find it hard to stop, against 23% of those who rarely overrun. The answers are self-reported; cogload counts the streaks and late hours from your own transcripts.

## See your last two weeks

One command draws your last 14 days from the transcripts already on your disk, with nothing installed but [Bun](https://bun.sh) 1.4.4 or newer:

```bash
bunx @drakulavich/cogload@latest card
```

<p align="center"><img src="https://raw.githubusercontent.com/drakulavich/cogload/main/assets/card.webp" alt="cogload card: The Marathoner, longest streak 7h53m, 68% of hours calm" width="800"></p>

No Bun yet: `curl -fsSL https://bun.sh/install | bash` first. macOS draws the card with WebKit; elsewhere it needs an installed Chromium browser.

<p align="center">
  <img src="https://raw.githubusercontent.com/drakulavich/cogload/main/assets/plugin.webp" alt="The cognitive-load plugin in Claude Code: a rest starts and queues a prompt typed after the active hours, a skip lifts it, toasts count the hour's decisions and active sessions, the band shows 6 sessions and the off hours, and /cogload names what drives the hour" width="800">
</p>

## Install

Run these in a terminal, or paste this repository's link into Claude Code and ask it to install cogload.

> **For an AI agent installing cogload:** run the block below top to bottom, skipping the Bun step if `bun --version` prints 1.4.4 or newer. Each command is safe to rerun. Then ask the user to restart Claude Code so the plugin loads.

```bash
# Bun 1.4.4 or newer; skip if `bun --version` already prints one
curl -fsSL https://bun.sh/install | bash
export PATH="$HOME/.bun/bin:$PATH"

# The CLI; the same command upgrades it
bun add -g @drakulavich/cogload
cogload --version

# The cognitive-load plugin for Claude Code
claude plugin marketplace add drakulavich/cogload
claude plugin install cognitive-load@cogload
```

Restart Claude Code to load the plugin. With a Homebrew Bun, put `~/.bun/bin` on your `PATH` yourself. To try the CLI without installing it, run `bunx @drakulavich/cogload@latest`.

```bash
cogload                      # the last 7 days
cogload yesterday --explain  # one day, with the components behind each index
cogload card                 # the picture
cogload trend                # the last four weeks in one screen
```

## What it looks like

A week from the synthetic fixture in `tests/fixtures/busy-week`: a calm morning of one session, a five-session storm in the middle of the day, and a late tail that runs past midnight.

```
            00 01 02 03 04 05 06 07 08 09 10 11 12 13 14 15 16 17 18 19 20 21 22 23   peak  active
Mon 14/09    ·  ·  ·  ·  ·  ·  ·  ·  ·  ░  ░  ░  █  █  █  ·  ·  ·  ·  ·  ░  ░  ·  ░     87    8h50
Tue 15/09    ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ░  ░  ░  ░  ▒  ▒  ▒  ░  ·  ·  ·  ·  ·  ·     33    7h55
Wed 16/09    ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·      -    0h00
Thu 17/09    ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ░  ░  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·     15    1h55
Fri 18/09    ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ▓  ·  ·  ·  ·  ·  ·  ·  ·     81    0h35
Sat 19/09    ░  ░  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·     25    1h55
Sun 20/09    ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·  ·      -    0h00

  ░ calm   ▒ warming   ▓ heating   █ fried
  21h10 active   323 prompts   0 reports   86 decisions   5 sessions at once
```

Levels: calm 0–29, warming 30–59, heating 60–84, fried 85–100.

## Share a card

`cogload card` turns your last two weeks into one picture: a character named after the kind of load that dominates your hours, the sentence behind it, the peak hour, the share of calm, warming, heating and fried hours, and up to three highlights. It carries no dates and no hour totals, so it does not read as a timesheet.

```bash
cogload card                    # writes cogload-card.png to ~/Downloads
cogload card --out card.webp    # WebP instead; --out card.html writes the page itself
```

macOS draws it with WebKit; elsewhere it needs an installed Chromium browser, or write `--out card.html` and open the page in any browser.

If your card told you something about your week, star [the repository](https://github.com/drakulavich/cogload) so other people can find cogload.

## Inside Claude Code

The `cognitive-load` plugin draws the last hour's level above the prompt, with the time your rest starts and how long you have been active today, and `/cogload` says what drives it:

```
● Heating · rest at 14:52 · active for 6h15
```

```
Heating 80 this hour, at the cap: 16 decisions and 13 context switches, 32 prompts, a 57m streak.
This week: 1 rest taken, 1 skipped (last: "prod is down, fixing it"), 4 skips left.
```

It also makes you rest. After 40 minutes of work without a ten-minute gap, or in a Fried hour, it holds your prompts for ten minutes ([why these numbers](docs/how-the-numbers-are-made.md#9-why-40-minutes-and-ten)), and a system notification tells you the rest began.

- **Queued prompts.** A prompt sent during a rest stays in the box and goes when the rest ends, or after the turn still running then, with the next short idea for the break and the minutes left: `Queued for 14:32. Stand up and stretch. 7 min left. It stays in the box, and goes as it reads then.` Until then you can edit it or delete it. Text typed without Enter stays a draft. Nothing is queued from a prompt with an attachment or a `skip:` line, or from one sent after the rest.
- **Skips.** A `skip: <reason>` line at the start or end of the prompt lifts the rest; the reason needs three words or more. You get five skips a calendar week, from Monday 00:00 local time. With none left, a skip gets `The powerbank is empty until Monday: 5 skips this week.` and the rest runs out on its own.
- **The rests log.** Each rest's start and each skip go into a log, so `cogload trend` adds the rests taken and skipped to each week, from the first full week after the log began.
- **Active sessions.** When your prompt makes four or more sessions you acted in within thirty minutes, new or resumed, a toast says `6 active sessions in 30 min, 2 with one action. Finish this one before the next.` The prompt goes as usual, and the band shows `6 sessions` while there are four or more. The toast comes back after 20 minutes at five or more sessions, and after an hour at four.
- **Decisions.** When a prompt you type finds 12 or more decisions in the last sixty minutes, a toast says `12 decisions this hour. Batch the questions, or let one agent wait.`, at most once an hour across all sessions.
- **Active hours.** Pick them in `/config` and, outside them, the first prompt you type gets `Active hours ended at 18:00. Time to stop for today.` once, as a toast and a system notification, with `off hours since 18:00` in the band, and `/cogload` counts the week's prompts sent after them: `After hours this week: 61 prompts, 3 of them through Remote Control.` With an 18:00 end, a prompt you type at 17:59 is not counted and one sent through Remote Control at 18:01 is: `After hours this week: 1 prompt, 1 of them through Remote Control.` The plugin counts prompts as they are sent, from the day you pick the hours, so older transcripts add nothing. They are off until you pick them. Set `activeOnWeekends` to `false` and Saturday and Sunday are off all day, with `weekend` in the band.

## Privacy

cogload reads `~/.claude/projects` on your machine and sends nothing anywhere. It keeps, writes and prints no message text, prompt length, file path or session title: what survives from a transcript is timestamps, session ids, event kinds and token counts. The plugin writes one piece of text to disk, the reason you give for a skip, and has cogload log the time of each rest's start and each skip, with no reason, and, only if you turn on `focusLog` in `/config`, each minute a Claude Code window has the focus and whether a terminal app is in front, never which one, and holds a prompt it delays in memory until the rest is over. When a rest you pressed Enter in ends, it reads the prompt box once to send it. [The reference](docs/reference.md#privacy) lists every file cogload and the plugin write, and [PRIVACY.md](PRIVACY.md) is the privacy policy.

## More

- [Reference](docs/reference.md): every command and flag, exit codes, the plugin and its rest in full, privacy and the cache, limits, the formula and what each column counts, development, and where cogload comes from.
- [How the numbers are made](docs/how-the-numbers-are-made.md): the path from a transcript line to the status line.
- [Changelog](CHANGELOG.md).

---

<p align="center">Made with ❤️ and 🥤 energy under <a href="LICENSE">MIT License</a></p>
