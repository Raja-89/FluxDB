# Contribution guide

This repository is currently private. No project-wide redistribution license has been selected. Discuss contributions and reuse with the maintainer first. Preserve third-party notices.

## Finding the code

- src/ holds the server, journal, parser, metrics and shard logic. flux.py is the native client. api.py and gateway_config.py implement the HTTP boundary.
- demo/ serves the bounded playground. web/ contains the operator dashboard. deploy/ and compose files configure isolated services.
- tests/ contains fast checks and browser harnesses. qa/ holds workload drivers and longer experiments. tools/ contains earlier baselines. scripts/ contains operator and validation entry points.
- docs/evidence/ is an archive. Add a new dated result set for a new run. Never replace a baseline with an unlabelled rerun.

## Proposing a change

Start a focused branch. Describe the failure or user-visible goal, expected invariant and smallest synthetic reproduction. Keep behavioral changes separate from formatting and data imports. Use C++20 and the checked-in .clang-format. Match existing Python and shell conventions. Run [the fast suite](TESTING.md) and the checks relevant to the changed boundary. Include exact commands, test outcomes and any skipped checks.

For persistence or wire changes, document backward compatibility, interrupted upgrade behavior and rollback. For performance claims include hardware, revisions, load shape, sample size, errors and latency percentiles. Report regressions too. Never commit tokens, private keys, operator state, live volumes, user data or raw machine paths. Report sensitive issues privately to the maintainer without attaching secrets.

Commit with a concise imperative subject. Explain why and how the change was verified. Before review, inspect `git diff --cached --check` and `git diff --cached --stat`. Publishing, release tagging and license decisions belong to the maintainer.
