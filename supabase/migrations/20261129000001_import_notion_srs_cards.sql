-- ============================================================
-- Import from Notion "CNIM Prep With Spaced Repetition" (SRS db)
-- 2 cards. Idempotent. Skips cleanly if the live cards table does
-- not have the canonical taxonomy columns.
-- ============================================================

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_name = 'cards' AND column_name = 'modality'
  ) THEN
    INSERT INTO cards (id, front, back, explanation, modality, case_type, card_type)
    VALUES
    (
      'c1000000-0000-0000-0000-000000000001',
      'In upper-extremity SSEP, what generates the cervical N13?',
      'Postsynaptic activity of dorsal horn interneurons in the lower cervical cord, recorded as a near-field potential over the posterior neck.',
      'Keep the three upper-extremity relays straight: N9 at Erb''s point (brachial plexus), N13 at the cervical spine (dorsal horn, near-field), and P14 at the scalp with a non-cephalic reference (far-field, caudal medial lemniscus). The P14 is the far-field peak that arises where the volley changes direction or conducting medium. Losing N13 with a preserved N9 localizes the problem to the root or cord.',
      'ssep', 'cervical', 'didactic'
    ),
    (
      'c1000000-0000-0000-0000-000000000002',
      'Which artery supplies the motor cortex that controls the face?',
      'The middle cerebral artery (MCA), via its superficial branches to the lateral convexity.',
      'Face and hand representation sit on the lateral convexity in MCA territory; the leg area lies on the medial surface in ACA territory. During aneurysm clipping or temporary occlusion, an isolated hand or face MEP change points to MCA compromise, while an isolated leg change points to the ACA.',
      'mep', 'vascular', 'didactic'
    )
    ON CONFLICT (id) DO NOTHING;
  END IF;
END $$;
