# Spec: count the prompts sent after the active hours

Extends `2026-12-02-cognitive-load-active-hours-design.md`. Issues:
[#279](https://github.com/drakulavich/cogload/issues/279) (phone prompts after
hours) and [#285](https://github.com/drakulavich/cogload/issues/285) (whether
to hold prompts after hours). Both ask for a count before anyone decides on a
hold, and one count answers both.

## Objective

After the active hours end, the plugin shows one toast and lets every prompt
go. Nobody knows how many prompts follow that toast, or how many come from the
phone. On 2026-12-03 a probe plugin on Claude Code 2.1.335 showed that a prompt
sent from the phone app reaches `prompt.submit` with `origin.kind` `bridge`,
while `session.attach` never fired and `$.session.surfaces()` stayed
`terminal` ([#279 comment](https://github.com/drakulavich/cogload/issues/279#issuecomment-7379294764)).
So the plugin can count Remote Control prompts, but it cannot tell the phone
from a web client.

After this change:

1. With active hours set, each `prompt.submit` from `composer` or `bridge`
   whose time falls outside them adds one to this week's counter: `typed` for
   `composer`, `remote` for `bridge`. The plugin counts every such prompt,
   whether a rest holds it, a `skip:` lifts the rest or it goes through. Other
   origins (answers, slash commands, other plugins) count nothing. Outside
   means what it means for the toast: `offSince` is not null, so before the
   start and after the end, and across midnight for hours like 22:00 to 06:00.
2. The counters live in a new store key `offHoursPrompts`: an array of
   `{ week, typed, remote }`, where `week` is the local Monday 00:00 in ms
   (`weekStart`). A prompt from a week the array does not hold yet appends a
   new entry. Nothing is dropped: a year of entries is about 2.3 KB. Every
   session shares the key, so a write lands only through `ifVersion` and reads
   the array again when another session wrote first, as `append` already does.
3. `/cogload` adds a line after the week line when active hours are set and
   this week's entry has a prompt in it, also when there is no week line (a
   week with no rest, skip or queued send). The count is `typed + remote`:
   `After hours this week: 61 prompts, 3 of them through Remote Control.`
   With no `remote`, the line ends after `61 prompts.`, and with one prompt it
   reads `1 prompt`. Without active hours, or with no entry for this week,
   there is no line.
4. The toast, the band, rests and `skip:` do not change.

```mermaid
flowchart LR
  P[prompt.submit] --> O{composer or bridge?}
  O -- no --> N[next]
  O -- yes --> H{outside active hours?}
  H -- no --> N
  H -- yes --> C[offHoursPrompts: this week's typed or remote +1] --> N
```

## Data and cost

Measured on the owner's two Macs over the 28 days to 2026-12-03, with active
hours taken as 09:00 to 18:00. Each Mac has its own store, so each counts only
its own prompts.

| Mac | Transcript files | Prompts | Outside the hours | Per week |
|---|---|---|---|---|
| Home | 162 | 1008 | 388 | 60 to 100 |
| Work | 607 | 4802 | 655 | 70 to 300 |

| Option | Per write | Kept, at the work Mac's volume |
|---|---|---|
| One `{ at, origin }` per prompt, 28 days | about 30 bytes each | about 660 entries, 20 KB rewritten on each prompt after hours |
| **One `{ week, typed, remote }` per week, kept** | about 45 bytes each | one entry a week, about 2.3 KB a year |

The weekly counters answer both issues, because the decision needs weekly
counts and not the minute of each prompt. They keep no text and no prompt
length: only two integers a week. The reference's privacy paragraph lists the
new key.

## What decides the next step

After four weeks of counts, the owner reads `/cogload` each week (or the store)
and decides in #285 whether a hold after hours is worth its own spec, and in
#279 whether Remote Control prompts need anything beyond the count.

## Definition of Done

- `claude plugin test plugin` has tests for:
  - with hours 09:00 to 18:00, a typed prompt at 20:00 makes this week's
    `typed` 1, one at 07:30 makes it 2, and one at 10:00 changes nothing;
  - with hours 22:00 to 06:00, a prompt at 15:00 counts and one at 23:00 does
    not;
  - a `bridge` prompt at 20:00 makes `remote` 1 and leaves `typed` at 0;
  - a prompt held by a rest at 20:00 and a `skip:` prompt at 20:01 count 2;
  - a prompt in a new week appends an entry and keeps last week's;
  - another session's write between this session's read and write still leaves
    both prompts counted;
  - without active hours, a prompt at 20:00 writes no `offHoursPrompts`;
  - `/cogload` with `{ typed: 58, remote: 3 }` this week prints
    `After hours this week: 61 prompts, 3 of them through Remote Control.`,
    with 1 typed and 0 remote prints `After hours this week: 1 prompt.`, with
    no rest, skip or queued send this week still prints the line, and with no
    entry for this week prints no such line.
- `docs/reference.md` names `offHoursPrompts` in the plugin's store list, and
  `PRIVACY.md` says this key is kept, unlike the entries it drops after seven
  days.
- `bun run check` passes, and so does `claude plugin test plugin`.
