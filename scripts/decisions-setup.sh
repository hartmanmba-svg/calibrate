#!/usr/bin/env bash
# Run once, yourself, from the calibrate root. Creates a PRIVATE decisions repo,
# its labels, the review policy and the first decision. Safe to re-run.
set -euo pipefail
HOME_REPO=hartmanmba-svg/decisions
TITLE="Reviews are graded on three levels: Missed it, Almost, Got it"

gh repo view "$HOME_REPO" >/dev/null 2>&1 || gh repo create "$HOME_REPO" --private --add-readme
for l in decision repo/calibrate repo/ionm-dashboard planned live superseded undecided adr; do
  gh label create "$l" -R "$HOME_REPO" --force >/dev/null
done
gh api "repos/$HOME_REPO/contents/REVIEW-POLICY.md" >/dev/null 2>&1 ||
  gh api -X PUT "repos/$HOME_REPO/contents/REVIEW-POLICY.md" \
    -f message="Add review policy" \
    -f content="$(base64 < docs/agents/seed/REVIEW-POLICY.md | tr -d '\n')" >/dev/null
existing=$(gh issue list -R "$HOME_REPO" --state all --limit 500 --json title --jq '.[].title')
grep -Fxq "$TITLE" <<<"$existing" ||
  gh issue create -R "$HOME_REPO" --title "$TITLE" --body-file docs/agents/seed/0001-rating-scale.md \
    --label decision --label repo/calibrate --label live
