---
name: merge-gate
description: Run before merging any PR. Checks the PR's decisions against the review policy.
---

1. Read the review policy.
2. `gh pr view <n> --json body,files`. List every choice in the diff that is visible outside its module. Record any that is missing with /decide, then fix the `Decisions:` line.
3. For each blocking decision without Joe's `Reviewed: approve`, say which and why, then stop. Ask on the board if one is running.
4. Otherwise `gh pr merge <n>`, then relabel its decisions `live` (remove `planned`).

The hook `.claude/hooks/merge-gate.mjs` re-checks this. If it refuses, report the refusal; do not route around it.
