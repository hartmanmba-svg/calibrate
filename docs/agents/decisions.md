# Decisions

Adapted from mattpocock/skills PR #1622 (MIT, (c) 2026 Matt Pocock).

**Store:** issues in `hartmanmba-svg/decisions`, labelled `decision`, `repo/calibrate` and one status.
**Policy:** `REVIEW-POLICY.md` in that repo. Read it before filing or merging:

    gh api repos/hartmanmba-svg/decisions/contents/REVIEW-POLICY.md -H "Accept: application/vnd.github.raw"

**Before working in an area**, read what is in force:

    gh issue list -R hartmanmba-svg/decisions --label decision --label repo/calibrate --state all --search "-label:superseded <keywords>"

## What is a decision

A choice between real alternatives that is visible outside its module: behaviour, data shape,
API design, public interface, dependency, anything the user sees. Private implementation and
style belong to code review and retro.

Record one when you pick an option the spec left open, when a human overrides you, when a
reviewer and author disagree (including "fix it later"), when a failed check changes the
approach, when something is removed or reversed, and for every one-way door.

## Format

One issue per decision, titled with the decision.

    **Decision:** <what was chosen, in the decider's words if any>
    **Rejected:** <each alternative and why it lost; write "reason not recorded" rather than invent one>
    **Door:** <one-way | two-way>. **Blast radius:** <what breaks, and for whom, if it is wrong>
    **Decided by:** <@human | agent (<skill>)> on <date>, at `calibrate@<short sha>`
    **Implemented in:** <PR or issue>
    **Reviewed by:** <@human on <date> | nobody yet>
    **Supersedes:** <#n | none>

## Status and state

`planned` until the code merges, then `live`. `superseded` once replaced: comment
"Superseded by #n" and close. `undecided` when nobody can settle it yet: list the options and
your recommendation. An issue stays **open** while it still needs a required review.
A review is a comment starting `Reviewed: approve` or `Reviewed: revert`, plus the reviewer's
name on **Reviewed by**.

## Pull requests

The PR body carries one line: `Decisions: hartmanmba-svg/decisions#12, #15` or `Decisions: none`.
