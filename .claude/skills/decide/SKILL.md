---
name: decide
description: Record a design decision as a GitHub issue. Use the moment the user settles a choice, or you make one that is visible outside its module (behaviour, data shape, API, interface, dependency, UI).
---

1. Read `docs/agents/decisions.md` and the review policy.
2. Search for an existing decision on the subject. A clarification edits it; a reversal is a new one that supersedes it.
3. Write the body to a temp file in the exact format. Take the sha from `git rev-parse --short HEAD`. Never invent a rejected alternative or its reason.
4. If the PR will touch a blocking path in the policy, or undoing it would need a data migration or break users, it is one-way. When unsure, one-way.
5. `gh issue create -R hartmanmba-svg/decisions --label decision --label repo/calibrate --label planned --title "<decision>" --body-file <file>`
6. Name the issue in the commit message and on the PR's `Decisions:` line. Carry on working; only blocking reviews wait, and only at merge.
