# CLAUDE.md

This file holds only what an agent got wrong here and no check catches yet.
`bun run check` (typecheck, Biome, Knip, tests) enforces the layout, the pure
core and how tests import, and its messages say where code goes. When a check
starts catching a line below, delete the line. If something here surprises or
confuses you, add one line under Surprises. The design is in
`docs/superpowers/specs/`; when it and the code disagree, say so.

## Rules

- **Privacy.** No message text, prompt length, file path or title is kept,
  written or printed, and that includes an error message that echoes a flag's
  value (#3 printed the `--projects` path). One exception: the plugin keeps a
  held prompt's text in `$.state` until the rest is lifted or the next prompt
  after it ends (#208). Changing this needs the spec first.
- **A flag lands with its behavior.** #3 parsed `--explain` before it did
  anything. A value flag rejects a value that starts with `-`.
- **A test asserts what differs with and without the behavior it pins** (#69).
  Tests use fixtures in the real transcript format, through `analyze()`,
  `report()` or the CLI.
- **CHANGELOG at release only.** A PR leaves `CHANGELOG.md` alone and puts
  its user-facing line in the PR body; the release PR collects them. PRs that
  each added a line under `### Fixed` conflicted in turn (#160 to #163).
- **A plugin store key keeps its type.** Every session shares the store, and
  one started before an update still runs the old code. 0.10.0 wrote a string
  to `spent`, which 0.9.x kept as a number, so each restarted the other's rest
  every 30 s and `skip:` stopped working. A new format gets a new key.

## Surprises

- A PTY merges stdout and stderr. To test one stream in a terminal, send the
  other elsewhere with `runHalfTerminal` (`tests/cli/card-cli.test.ts`).
- Every `claude --plugin-dir` run shares one plugin store (`<name>@inline`),
  so a scenario inherits the last run's rest and `phrase`. Start each with
  `CLAUDE_CODE_PLUGIN_CACHE_DIR=$(mktemp -d)`.
- `plugin/.claude-plugin/types` is refreshed only by an interactive
  `claude --plugin-dir plugin`, not by `-p` or the installed plugin. Its first
  line names the version; stale types fail `bun run typecheck` on props the
  tests use (2.1.299 lacked `isCollapsed`).
