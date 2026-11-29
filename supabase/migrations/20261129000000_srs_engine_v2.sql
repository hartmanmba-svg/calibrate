-- ============================================================
-- SRS engine v2
-- ============================================================
-- 1. Persist FSRS learning-step position. Without it every card
--    rated "Got it" while learning was re-scheduled at 10 minutes
--    forever and never graduated to day-scale intervals.
-- 2. Per-user study settings: timezone (streaks + daily limits by
--    local day), daily new-card limit, target exam date.
-- 3. Repair cards stuck in the learning loop.
-- All statements are idempotent.
-- ============================================================

ALTER TABLE card_reviews
  ADD COLUMN IF NOT EXISTS learning_steps INTEGER NOT NULL DEFAULT 0;

ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS timezone TEXT,
  ADD COLUMN IF NOT EXISTS new_cards_per_day INTEGER NOT NULL DEFAULT 15
    CHECK (new_cards_per_day BETWEEN 0 AND 200),
  ADD COLUMN IF NOT EXISTS exam_date DATE;

-- Cards already reviewed at least once and still sitting in
-- 'learning' have completed step 0. Put them on step 1 so the next
-- "Got it" graduates them instead of looping at 10 minutes.
UPDATE card_reviews
   SET learning_steps = 1
 WHERE state = 'learning'
   AND reps >= 1
   AND learning_steps = 0;

-- Session builder and forecast read reviews by user + due date.
CREATE INDEX IF NOT EXISTS idx_card_reviews_user_due
  ON card_reviews (user_id, due);

-- review_log.fsrs_state is NOT NULL but older app code never sent it,
-- so inserts were rejected. Give it a default so any lingering client
-- writes succeed; new code always sends the pre-review state.
ALTER TABLE review_log
  ALTER COLUMN fsrs_state SET DEFAULT 'new';
