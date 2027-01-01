---
name: decision-review
description: Catch Joe up on decisions awaiting review and take his verdicts in one reply.
disable-model-invocation: true
---

1. `gh issue list -R hartmanmba-svg/decisions --label decision --state open --limit 200 --json number,title,body,labels,url`
2. Lead with blocking ones, then by blast radius. Fold supersession chains into the newest.
3. For each: what the area did before, what changed, what was rejected, the door, your own doubt if you have one, and what to check. Link from the words, not the number. Show a diff or small diagram where it beats prose.
4. Ask for one reply naming anything to revert, question or supersede. Anything unnamed counts as read, **not** as approved for one-way doors: ask Joe to name those he approves.
5. Joe posts approvals himself. Print the commands for him to run in his own terminal, one per decision:
   `gh issue comment <n> -R hartmanmba-svg/decisions --body "Reviewed: approve"`
   After he approves, close the issue.
   Then record any supersede with /decide and open a thread for each question.
