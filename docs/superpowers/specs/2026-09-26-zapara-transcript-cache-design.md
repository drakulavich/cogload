# cogload cache: parse each transcript once

Extends `2026-09-17-zapara-design.md`. Everything not mentioned here stays as
that spec says.

## Purpose

A 14-day card on a busy machine reads 816 transcripts, 1.6 GB, and parses
about 1 GB of it. With a warm disk cache that is 0.5 s of reading and 2.3 s of
`JSON.parse` on every run, although between two runs only the transcripts of
the sessions still open have changed: 8 files in the last day, against 816 in
the window. `derive` takes 21 ms. The time goes into parsing text that was
parsed the run before.

cogload keeps the events it parsed from each transcript in one SQLite file and
parses a transcript again only when the file has changed; of a transcript that
only grew it parses the new lines (Resuming a transcript that grew). Every command uses
the same cache: `card` and the grid on demand, and `status` each time a status
line finds its file stale.

The cache changes how fast a run is and nothing else. Over transcripts that
do not change during the run, a run with the cache, a run without it and a
run with a broken cache print the same stdout and exit the same way.

## What is stored

The transcripts are the system of record. The cache is data derived from
them: any row can be thrown away and rebuilt from the transcript it came
from, and so can the whole file. That decides the design below. There are no
migrations, every doubt resolves to a miss, and durability is traded for
speed.

One SQLite database, `~/.claude/cogload/cache.db`, opened with `bun:sqlite`
(built into Bun, so the rule of no runtime dependencies holds). `~` is `HOME`
from the environment, as for the status file: an empty `HOME` means no cache,
not a fallback path. The directory is created 0700 and the database 0600, by
`chmod` on each directory as it is made, and by creating the database
itself with an exclusive 0600 open before SQLite opens it (SQLite would create
it 0644 less the umask; it gives `-wal` and `-shm` the database's mode). The process umask is not
touched: it would outlive the cache and narrow the card the same run writes,
so a card written with the cache on came out 0600 and with `--no-cache` 0644.
Modes are set only when cogload creates the directory or the file; one that
exists keeps the mode it has, so a mode the person chose is not reset by the
next run.

```sql
PRAGMA user_version = 1;       -- storage format
PRAGMA journal_mode = WAL;     -- leaves cache.db-wal and cache.db-shm beside it
PRAGMA synchronous = NORMAL;   -- a lost last transaction is only a slower run
PRAGMA busy_timeout = 2000;

CREATE TABLE transcript (
  dev      INTEGER NOT NULL,   -- device and inode of the file: the key
  ino      INTEGER NOT NULL,
  parser   BLOB    NOT NULL,   -- fingerprint of the parser that wrote the row
  size     INTEGER NOT NULL,   -- bytes parsed: the log offset reached
  mtime_ms REAL    NOT NULL,
  tail     BLOB    NOT NULL,   -- SHA-256 of the last 4 KiB parsed, or all of it if shorter
  from_ms  REAL    NOT NULL,   -- the cutoff the bytes were parsed with
  used_at  INTEGER NOT NULL,   -- epoch ms of the last run that read or wrote the row
  events   BLOB    NOT NULL,   -- encoded events, below
  PRIMARY KEY (dev, ino)
);
```

A second table holds what a parse of the next lines needs. It came later, and
`user_version` stays 1: two installed versions share one `cache.db`, and each
deletes a file whose version is not its own, so a bump would make them delete
each other's in turn. `CREATE TABLE IF NOT EXISTS` adds the table to a database
an older cogload made, and an older cogload never looks at it.

```sql
CREATE TABLE IF NOT EXISTS resume (
  dev      INTEGER NOT NULL,   -- the transcript row's key
  ino      INTEGER NOT NULL,
  size     INTEGER NOT NULL,   -- the transcript row's size and from_ms: the row
  from_ms  REAL    NOT NULL,   --   this state was written with
  offset   INTEGER NOT NULL,   -- where the first line not yet ended begins
  ended    INTEGER NOT NULL,   -- how many of the row's events lie before offset
  state    TEXT    NOT NULL,   -- JSON, the parser's state at offset
  PRIMARY KEY (dev, ino)
);
```

`state` is `{ lastTs, lastMode, pendingModeChanges, seenRequestIds, askedIds }`:
the last timestamp, the last permission mode, how many mode switches wait for
a first timestamp, the `requestId` of each response whose tokens were counted,
and the id of each question or plan put to the human. An id is 28 to 30 bytes. In the
236 transcripts of six days on this machine the longest had 834 ids and all of
them 12,774, so a state is at most about 26 KB and all of them under 400 KB,
beside a `cache.db` of megabytes. Every id is kept, though repeats came within 7 lines
of each other: a dropped one could count a response twice.

The `transcript` table keeps its rowid: SQLite advises against `WITHOUT ROWID` for rows
holding large blobs, and one transcript's events reach about 1 MB. There is
no index on `used_at`; at under a thousand rows a full scan costs nothing.

### Old transcripts

A file older than the window by mtime is opened for its last `"timestamp"`
(`2026-09-17-zapara-design.md`, scan rules), because a synced or restored
file can hold newer records than its mtime says. On a machine with 3,000
transcripts about 2,970 of them are such files, and none has changed since the
last run. So the answer is remembered, in the same database:

```sql
CREATE TABLE IF NOT EXISTS tails (
  version INTEGER PRIMARY KEY,  -- format of the answers, 1 today
  answers BLOB    NOT NULL      -- 6 float64 a file: dev, ino, size, mtime_ms, ctime_ms, last_ms
);
```

`last_ms` is the timestamp the tail read found, or minus infinity when it found
none. It does not depend on the window, so a run over 1 day and a run over 28
use the same answer.

All files share one row: 48 bytes a file, 144 KB at 3,000 files and 1.4 MB at
30,000. Reading it takes 0.4 and 2.4 ms and writing it 1.4 and 3.0 ms; a row
per file took 3 to 25 times as long.

**Reuse.** An answer is used when device, inode, size, mtime and ctime all
equal the `stat` the scan already does; anything else is a miss and the tail is
read again. ctime is in the key because `utimes` cannot set it back: a rewrite
in place that keeps the size and restores the mtime is still noticed. The
`stat` comes before the read, so a file that changes between them is stored
under a key it no longer has. A file with inode 0, or whose tail could not be
read, is not remembered.

**Writes.** A run that read no tail writes nothing. One that did writes the row
once, as soon as the walk ends and before any transcript is read. It then holds
only the files that walk saw, which is how a deleted file's entry goes away; a
run over another `--projects` tree drops the first tree's entries the same way,
and the next run there reads its tails once more.

A walk that lasts longer than a second also writes about once a second while it
reads tails: what the database held, plus what this walk has learned. The
plugin kills `cogload status` after 10 s, and on a slow disk a run that saved
only at its end would start from nothing every time. The entries of files not
reached yet stay, so each killed run leaves more than it found. A walk under a
second, as on a healthy disk, never does this.

What cannot be saved is one `stat` a file, made one after another: a disk that
takes 5 ms for each still needs 15 s for 3,000 files, and there no number of
runs is enough.

**Concurrent runs.** The last writer wins with the whole row. What another run
learned meanwhile is read again by a later run; no answer can be wrong, since
each carries its own key.

**Versions.** `version` is raised by hand when `lastTimestampMs` would answer
differently for the same bytes or the entry changes shape; the parser
fingerprint does not cover either. Each version has its own row and never
touches another's, so two installed versions work side by side. That is also why
`user_version` stays 1: raising it would make them delete each other's
database in turn. A cogload from before this table ignores it, and a database
it wrote gets the table on the next run, its transcripts still hits.

**Failure.** A row that is missing or cannot be decoded counts as no answers.
A read that fails as corrupt replaces the
database as a failed lookup does (see Failure). With `--no-cache` or the cache
off, every tail is read, as before this table.

| case | tail checks (`--verbose`) | output |
|---|---|---|
| first run, 3 old files | 3 | as `--no-cache` |
| the same run again | 0 | same |
| the same over a wider or narrower window | 0 for a file already asked | as `--no-cache` |
| an old file rewritten in place with a record in the window, same size and mtime | 1 | the record counts |
| an old file replaced by a restored copy with an old mtime and a record in the window | 1 | the record counts |
| an old file deleted, another added | 1 | the row holds the files that exist |
| `--no-cache` after any of these | all | the reference |
| killed in the walk after some seconds | | the next run reads only the tails that run had not saved |

`--verbose` prints `N tail checks`: how many files this run opened only for
their tail, as before. A remembered file is not opened, so it is not counted.

### Versions

A database whose `user_version` is not the one this cogload
writes is deleted with its WAL files and created again.

`parser` is the parser fingerprint: the SHA-256 of `src/lib/transcripts/parse.ts`,
`src/lib/types.ts` (which defines `Event`) and `src/lib/transcripts/cache.io.ts`
(which encodes and decodes the events) read from disk at start-up. `parse.ts`
imports nothing else, and the three files ship in the npm package, so the
fingerprint is the same from a checkout or an install.
Every row carries the fingerprint of the run that wrote it, and a row with
another fingerprint is never a hit. The fingerprint lives in the row rather
than once per database because two versions of cogload can run at the same
time: an old run that started before an upgrade may still write its rows
after a new run has cleaned up, and those rows must not pass for current.
Any edit to the parser, the event shape or the cache's own code reprocesses
everything, and nobody has to remember a version bump. A release that edits
none of them keeps every row: `cache.io.ts` changed in 4 of the 26 releases
up to 0.27.1.

The package version was in the fingerprint until 0.27.1, so every release
threw the cache away although `parse.ts` had not changed since 0.18.0 nor
`types.ts` since 0.19.0.

What else decides the stored events, and what covers it:

| Decided by | Covered by |
| --- | --- |
| a module `parse.ts` would import | `bun lint` fails on any import in `parse.ts` but `import type` |
| the cutoff passed to `parseTranscript` | `from_ms` in the row |
| `encode` and `decode` in `cache.io.ts` | the file is in the fingerprint |
| how the bytes become text (UTF-8, line by line) | `parse.ts` does it |
| the Bun version | nothing needed: `parse.ts` uses `JSON.parse`, `Date.parse` on ISO 8601 UTC times and string and regular expression operations that ECMAScript defines |

| Run before | This run | Result |
| --- | --- | --- |
| 0.28.0 | 0.28.1, the same three files | every unchanged file hits, 0 files read |
| 0.28.0 | 0.28.1, one byte of one of them differs | every file misses |
| 0.27.1 or older | the first version without the package version in the fingerprint | every file misses, this once |
| 0.27.1 and a newer one in turn, sharing `cache.db` | either | the files the other wrote miss and are written again; the output is right |

### Encoding

`events` is UTF-8 JSON,
`{ "sessions": [id, …], "events": [[ts, kind, sessionIndex, tokens?], …] }`,
where `kind` is the event kind's name and `tokens` appears only on `output`
events. It holds what `parseTranscript` returned, in order, and nothing else.
This is only the storage format: on a hit it is decoded back into the same
`Event` objects, session ids included, before anything else sees them. No
forward or backward compatibility is needed, because a format change is a
new `user_version` and the rows are rebuilt.

### Key

A row is keyed by the file's device and inode, not by anything derived from
its path. A hash of the path would be reversible by guessing, since the paths
follow a known pattern (`~/.claude/projects/<encoded project dir>/<session
uuid>.jsonl`), and a salt stored in the same database would not help once a
copy of the file leaves the machine. With `(dev, ino)` the database holds
nothing that points at a path. A renamed transcript keeps its inode and is
still a hit, correctly, since its bytes are the same. An inode reused by a new
file after a deletion is a hit only if the new file matches `size`,
`mtime_ms` and `tail` all at once. If its bytes are the same, so are its
events; otherwise it is the accepted case of a rewrite that keeps the last
4 KiB, below. A file
whose `stat` reports an inode of 0, as some file systems do, is parsed and
never cached. The path order that the core needs comes from `scan`, never
from the database.

## A run with the cache

`scan` returns each file it kept as `{ path, dev, ino, size, mtimeMs }` from the
`stat` it already does, instead of the bare path; a file that vanishes or
fails `stat` is skipped, as today. For each file, in the sorted path order
that `scan` returns and `analyze()` also uses, `report()`:

1. looks `(dev, ino)` up; the row is a candidate when `parser` is this
   run's fingerprint, `size` and `mtime_ms` match the scan's `stat` and `from_ms` is not later than this
   run's cutoff, since events parsed from an earlier cutoff hold every event
   a later one needs;
2. for a candidate, reads the file's last 4 KiB (or all of it, if shorter);
   the row is a hit when their SHA-256 equals `tail`. mtime alone is not
   trusted: a sync, a restore or a skewed clock can leave it unchanged
   over different bytes, which is the reason `scan` already reads tails;
3. on a hit, uses the stored events and reads nothing more;
4. on a miss, opens the file, takes `fstat` on the handle, reads up to the size
   it gave, takes `fstat` again, and parses with `parseTranscript(text, cutoff)`,
   or parses only the new lines when the row can be resumed (below). The row
   stores the first `fstat`'s values and the tail of the bytes up to that size. It is
   written when every byte up to that size was read and the second `fstat` gives
   the same size and mtime, or a larger size: a file that grew during the read is a
   log someone appended to, and the bytes before the first size are what they
   were. Otherwise the events are used for this run and nothing is cached.

### Resuming a transcript that grew

The transcript of a session in use grows between any two runs, so its row is never
a hit, and `cogload status` runs about once a minute. A miss resumes when all of
these hold:

- a row with this run's fingerprint exists for `(dev, ino)`, and its `from_ms`
  is not later than this run's cutoff;
- a `resume` row exists with that row's `size` and `from_ms`;
- the file is larger than `size`;
- the 4 KiB before `size` still have the hash `tail`.

It then reads from `offset` (or from the start of those 4 KiB, if that is earlier) to
the end, parses the text from `offset` with `state`, and puts the new events
after the first `ended` events of the row. The new row keeps the old `from_ms`: its
events were parsed from there, and a later cutoff would claim less than it holds.

Anything else is a full read, as without a row:

| The file since the row was written | What the run does |
| --- | --- |
| three records appended | parses those three |
| half a record appended, then its other half | parses the half as today (it is not JSON, so it gives nothing), then the whole record once |
| a whole record appended without its newline | counts it; the next run parses that line again and drops the first copy of its events |
| appended to again while this run reads | parses up to the size at the open, writes the row; the next run resumes from it |
| no newline in it yet | full read each time: there is no whole line to resume after |
| cut shorter, or cut and grown past `size` | full read: smaller than `size`, or `tail` differs |
| a line before the last 4 KiB removed or added | full read: the bytes before `size` moved, so `tail` differs |
| replaced by a file with another inode | full read: no row |
| same size, another mtime | full read: it did not grow |
| past the longest string the engine can hold | skipped, as a full read skips it |
| the row was written by another version | full read: its fingerprint differs, whatever `resume` holds |
| run with a wider window than the row's | full read, and the row now has the wider window |

A resume and a whole parse are one function: `parseTranscript` starts it with no
state. It takes the state before the last, unended line, so what is stored never
depends on a line that may still change.

The `resume` row is written in the transaction that writes its `transcript` row, so
a killed run leaves either both or neither. Of two runs at once the last to commit
leaves its own pair, even if it read less, and the next run resumes from there. If
the upsert below kept a wider row instead, the state no longer has that row's
`from_ms`, and the next run reads the file whole.

A rewrite is unseen when it leaves the 4 KiB before `size` as they were
and the file longer. Nothing Claude Code is known to do gives that: it appends, compaction
included, and taking a record out or putting one in moves every byte after it. Moved bytes look
unmoved only when more than 4 KiB of lines repeat exactly; each record of a real transcript has its own `uuid`. A
restore or a sync brings a new inode, or other bytes at `size`. What is left is an
edit in place, of the same length, more than 4 KiB before the end, such as a
secret masked with as many characters. It changes a number only if it changes a
timestamp, an id or a token count. Without the resume the next append would have
picked that edit up; now the row keeps the old events until the parser
changes or a wider window is asked for. Closing it means hashing the whole
file on each run, the read this avoids, so it is accepted; `--no-cache` rules it out.

### What the check proves

The transcript is an append-only log, and `size` with `tail` is what a log
consumer keeps: an offset, and a check on the bytes just before it. The check
catches a rewrite that reaches the end of the file, which is what a restore or
a sync of a different copy does. It does not catch a rewrite of the same
length that keeps the inode, the mtime and the last 4 KiB; proving that would
mean hashing the whole file, which is the read the cache exists to avoid.
That case is accepted: Claude Code only appends to a transcript, and a run
with `--no-cache` is the way to rule the cache out. The same check
is what a resume rests on.

The hits are one `SELECT` over the `(dev, ino)` pairs of the run, and each miss looks up its row to resume from with one more. All writes, the `used_at`
updates and housekeeping go in one `BEGIN IMMEDIATE` transaction at the end
of the run; only the `tails` row is written earlier (Old transcripts). The events from hits and misses are concatenated in that sorted
path order, the order `analyze()` builds, so equal events keep their order
and the result cannot depend on which files hit.

### Concurrent runs

A status line runs `cogload status` over one day while a
`card` may run over fourteen. Two runs can write the same row, and a plain
upsert would let the narrow run replace the wide row: every `card` after it
misses, the status line narrows the row again, and the cache stops helping
the run it was built for. The write is therefore conditional:

```sql
INSERT INTO transcript (…) VALUES (…)
ON CONFLICT(dev, ino) DO UPDATE SET …
WHERE NOT (transcript.parser = excluded.parser AND transcript.size = excluded.size
           AND transcript.mtime_ms = excluded.mtime_ms
           AND transcript.tail = excluded.tail
           AND transcript.from_ms <= excluded.from_ms);
```

A row for another version of the file, or from another parser, always
replaces the old one; a row for the same file and parser replaces it only when
it covers more. Parsing is
deterministic, so two runs writing the same version write the same events,
and whichever commits last leaves the wider coverage in place. Run one
after the other, a narrow run never writes over a wide row, since the wide
row is already a hit for it; only two runs that both miss and commit in the
wrong order reach this condition. No deterministic test can stage that, so
the `WHERE` is a guard the tests do not pin.

### Files that change during a run

The guarantee of identical output covers transcripts that do not change
during the run. A transcript being written while cogload reads it gives
different answers from one run to the next with or without a cache. A run reads up to the
size at the open, so a file appended to meanwhile is cached as it was then: leaving it
out of the cache, as before the resume, meant that a busy session was read whole every
time. The `fstat` pair keeps out a file that was rewritten or cut during the read.

### Housekeeping

In the same transaction, rows with `used_at` older than 90
days, the widest window cogload accepts, are deleted, and so is each `resume` row
left without its `transcript` row, by this or by an older cogload. There is no `VACUUM`;
the file stays at a few megabytes.

## The core

`analyze(transcripts, window)` stays as it is, for the tests that feed it
text. It becomes `parseTranscript` over each transcript followed by a new
export, `analyzeEvents(events, window) → Day[]`, which is `derive` over events
that were parsed already. Both stay pure; the cache lives entirely in the shell.
`analyzeEvents` exists for `report()`. Tests do not import it: their entry
points stay `analyze()`, `report()` and the CLI, as `CLAUDE.md` says.

## A run without a usable cache

The first run, one after the parser changed and one with `--no-cache` read every
transcript whole. About 40% of those bytes are record types the parser ignores, so
it finds the lines to read in the bytes, and only they are decoded and parsed, one
at a time. Those are the lines with a `"type"` key whose value is one of the
parser's own list (`user`, `assistant`, `permission-mode`), with or without spaces
around the colon. A nested `"type"` matches too: that line is parsed and then
ignored by its own type, as before. Text that quotes a record does not match, since
JSON escapes the quotes inside a string. A type name written with `\u` escapes, which
no JSON writer does to a letter, is not found.

7 days on one machine, 144 files and 1,006 MB, medians of 7 runs: 2,204 MB resident
and 0.83 s before, 1,145 MB and 0.64 s after.

## Failure

The cache is never a reason for a run to fail or to change its answer.

- The database cannot be opened, is locked past a 2 s `busy_timeout`, or
  fails a query: the run parses every file as it does today and writes
  nothing to the cache.
- The file is not a database, is corrupt, or has another `user_version`:
  it is deleted along with its WAL files and created again, once; if that
  fails too, the run goes on without a cache. Corruption past the header
  shows only when the lookup reads a damaged page, so a lookup that fails
  as corrupt is treated the same way: the file is recreated and the run
  misses every file and fills the new one. Damage where only the `resume` rows lie
shows at the write, which reads all of them: the file is recreated then and the next run
fills it. Either way the run deletes the
  file only if the path still holds the one it opened (same device and
  inode). For a file that fails to open, the run takes that identity
  before the open, and if there was no file it deletes nothing. If
  another run has already recreated the file, this run opens that one
  instead, so a run that failed on the old file never deletes another's
  fresh cache. The check and the delete are two steps: two runs that fail
  on the same file within the same instant can both pass the check, and
  the later delete can take the file the earlier run just made. That
  run then goes without a cache.
- A row whose `events` does not parse or does not have the shape above is a
  miss, and the row is deleted in the run's write, so the miss's fresh row
  takes its place; the conditional upsert alone would keep the broken row,
  which matches on parser, size, mtime and tail.
- No cache error is printed, and none reaches the exit code.

## CLI

- `--no-cache` runs without reading or writing the cache, for any command.
  `--help` gains the line `--no-cache        parse every transcript again`.
- `--verbose` gains one line after `read`:
  `cache   810 hits, 6 misses` (or `cache   off` with `--no-cache`, when
  the cache could not be opened, or when its lookup failed).
- On a miss the `read` line counts only the files that were read.

## Privacy

The base contract forbids keeping a file path. The cache keys each row by
the file's device and inode and stores nothing derived from the path. For a
transcript older than the window it keeps five numbers from `stat` and the
time of its last record, under the same key. Events
carry what they carry today: timestamps, session ids, kinds and token counts. The state to
resume with adds the ids of responses, questions and plans (`req_…`, `toolu_…`), which
Claude's API makes up at random, and the name of the last permission mode. No message text, prompt
length or title is stored. The base spec's privacy paragraph gains one
sentence saying so, in this change. A transcript whose events carry a session
id that is not a UUID is parsed and counted as usual but never cached, so a
hand-made file cannot copy its own text into the cache. For the same reason a state is
stored only when each id is `req_` or `toolu_` with 20 to 40 letters and digits (all 12,774
measured had 24) and the mode is one word of letters. Any other transcript is
cached without a state and read whole when it grows.

## Project rules this changes

`CLAUDE.md` and the base spec's architecture section:

- `src/cache.ts` joins the shell. It is the only module that uses
  `bun:sqlite`, reads `src/parse.ts` and `src/types.ts` for the parser
  version, or writes the cache; `src/image.ts` and `src/statusfile.ts` keep their own rules.
- The list of modules allowed to write a file becomes three:
  `image.ts` (the card), `statusfile.ts` (the status file), `cache.ts`
  (the cache).

## Testing

CLI tests over fixture project trees in the real transcript format, with
`HOME` pointing at a temporary directory so no test touches the real cache.
Existing CLI tests get the same `HOME`, or they would start writing to it.

"Same output" below means the same stdout and exit code; the `--verbose`
lines on stderr differ by design and are asserted on their own.

- A second run prints the same output as the first and as a `--no-cache`
  run, and its `--verbose` cache line reports a hit for every file.
- A typed prompt appended to one transcript, inside the window, raises that
  hour's `prompts` by one in the output, and the cache line reports exactly
  one miss.
- A one-day run followed by a seven-day run over the same tree: the second
  run prints what `--no-cache` prints for seven days, including events older
  than the one-day cutoff.
- A seven-day run, then a one-day run, then a seven-day run: the third run
  reports a hit for every file, so the narrow run did not replace the wide
  rows.
- A transcript rewritten with different bytes of the same length, its mtime
  set back with `utimes`: the next run reports that file as a miss and prints
  what `--no-cache` prints.
- A cache row with garbage in `events`, and a `cache.db` that is plain text,
  each give the `--no-cache` output and exit 0; after the garbage row, the
  run after next hits every file.
- A `cache.db` whose header is intact but whose second page is garbage
  gives the `--no-cache` output, and the run after it hits every file.
- A lookup that fails prints `cache   off` under `--verbose`.
- The directory and the database are 0700 and 0600 when created, and keep
  modes set on them afterwards.
- An unwritable `~/.claude/cogload` gives the `--no-cache` output and exit 0.
- The cache files contain neither the fixture's paths nor any of its message
  text, nor the SHA-256 of any fixture path.
- A transcript renamed within the tree is a hit on the next run, and its
  output matches `--no-cache`.
- A 1 MB transcript that grew: the next run prints what `--no-cache` prints and its
  `read` line says 0.0 MB. The same over a chain of appends that splits what the
  state carries: a `requestId` repeated, a question and its answer, a mode switch,
  half a record, a record without its newline.
- After a cut, an edit within the last 4 KiB, or a wider window, a transcript that then grew is
  read whole and prints what `--no-cache` prints.
- A transcript appended to during its first read is resumed by the next run.
- A row an older cogload rewrote, beside a state from before, is not resumed.
- A database without the `resume` table gains it and keeps its rows.
- A `cache.db` damaged only in its `resume` rows gives the `--no-cache` output, and
  is recreated: the run after next resumes again.
- An id or a mode that is not of the known shape is not in the cache files.
- An old-parser row for an unchanged file (written by a test with another
  fingerprint in `parser`) is a miss.
- The same source under another package version hits every file and reads none;
  with `types.ts`, `parse.ts` or `cache.io.ts` changed as well, every file is a miss.

Mutations to check the tests, one line each: a hit that ignores `size` must
fail the appended-prompt test; a hit that ignores `from_ms` must fail the
one-day-then-seven-days test; a hit that ignores `tail` must fail the rewritten-file
test; a hit that ignores `parser` must fail the old-parser test.

Performance target: a warm `cogload card --json` on this machine, with no
transcript changed since the last run, under 1 second.
