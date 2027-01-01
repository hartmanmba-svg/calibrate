---
name: decision-review
description: Brief Joe on decisions awaiting review. He gives verdicts himself with scripts/review.mjs.
disable-model-invocation: true
---

You brief. Joe judges. Never post a verdict or run `scripts/review.mjs`.

1. `gh issue list -R hartmanmba-svg/decisions --label decision --label repo/calibrate --state open --limit 200 --json number,title,body,labels,url,createdAt`
2. Check each against the code. Report **drift**: the code does something other than the record says.
3. Read `git log` since the oldest open decision. Report choices visible outside a module with **no record**, and file them with /decide.
4. Brief one-way doors first. For each: what the area did before, what changed, what lost, your doubt if you have one, and one concrete thing to check. Fold supersession chains into the newest. Use a diff or small diagram where it beats prose. Skip the record fields; Joe sees them in the reviewer.
5. End with: `node scripts/review.mjs`, in your own terminal.
6. Afterwards, on request: for each `Reviewed: revert`, plan the revert and record it with /decide; answer each comment in its issue.
