**Decision:** Learners grade each card on three levels, "Missed it / Almost / Got it", mapped to FSRS Again / Hard / Good. `review_log.rating` accepts only 1, 2, 3.
**Rejected:** showing FSRS's own names (CLAUDE.md forbids it; reason not recorded). A fourth "Easy" level (reason not recorded).
**Door:** one-way. **Blast radius:** scheduling and review history; `review_log` is append-only, so past reviews can never say "Easy".
**Decided by:** @hartmanmba-svg per CLAUDE.md (confirm: human or agent?) on 2026-04-22, at `calibrate@e518d55`
**Implemented in:** commit e518d55 (direct to main, no PR)
**Reviewed by:** nobody yet
**Supersedes:** none
