// bun test --parallel sets FORCE_COLOR in its workers under a TTY, and the CLIs the tests spawn would colour the stderr they compare.
delete process.env.FORCE_COLOR;
process.env.NO_COLOR = "1";
