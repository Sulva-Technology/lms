-- Question bank and rubrics.
--
-- A question bank lets a lecturer write a question once and reuse it across
-- quizzes and terms. Entries carry their answer key, so only staff ever read
-- them: the owner always, and colleagues at the same school when the owner
-- shares an entry.
--
-- A rubric is the marking scheme for an assignment: criteria, each with levels
-- worth points. It is stored on the assignment as JSON because it is always
-- read and written whole, and students are meant to see it before they start.
-- The marks a lecturer gives against it live on the submission, where the
-- grading guard from migration 049 already stops a student writing them.

CREATE TABLE IF NOT EXISTS question_bank (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    university_id    UUID NOT NULL REFERENCES universities(id) ON DELETE CASCADE,
    owner_id         UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    topic            TEXT,
    question_text    TEXT NOT NULL CHECK (char_length(question_text) BETWEEN 3 AND 4000),
    question_type    TEXT NOT NULL CHECK (question_type IN ('multiple_choice', 'multi_select', 'boolean', 'short_answer', 'essay')),
    points           NUMERIC(6,2) NOT NULL DEFAULT 1 CHECK (points > 0),
    -- [{ "text": "...", "isCorrect": true }]
    options          JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(options) = 'array'),
    accepted_answers TEXT[] NOT NULL DEFAULT '{}',
    explanation      TEXT,
    shared           BOOLEAN NOT NULL DEFAULT false,
    times_used       INTEGER NOT NULL DEFAULT 0,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at       TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS question_bank_owner_idx ON question_bank (owner_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS question_bank_shared_idx ON question_bank (university_id, topic) WHERE shared AND deleted_at IS NULL;

ALTER TABLE question_bank ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Owners and colleagues read the question bank" ON question_bank;
CREATE POLICY "Owners and colleagues read the question bank" ON question_bank
FOR SELECT USING (
  owner_id = auth.uid()
  OR (shared AND is_staff_in(university_id))
  OR is_university_admin(university_id)
);

DROP POLICY IF EXISTS "Staff add to their question bank" ON question_bank;
CREATE POLICY "Staff add to their question bank" ON question_bank
FOR INSERT WITH CHECK (owner_id = auth.uid() AND is_staff_in(university_id));

DROP POLICY IF EXISTS "Owners edit their question bank" ON question_bank;
CREATE POLICY "Owners edit their question bank" ON question_bank
FOR UPDATE USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid() AND is_staff_in(university_id));

GRANT SELECT, INSERT, UPDATE ON public.question_bank TO authenticated;
GRANT ALL ON public.question_bank TO service_role;

-- Rubrics -------------------------------------------------------------------
-- [{ "id": "c1", "title": "Argument", "description": "...",
--    "levels": [{ "label": "Excellent", "points": 10, "description": "..." }] }]
ALTER TABLE assignments ADD COLUMN IF NOT EXISTS rubric JSONB;
-- { "c1": { "points": 8, "level": "Good", "comment": "..." } }
ALTER TABLE assignment_submissions ADD COLUMN IF NOT EXISTS rubric_scores JSONB;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assignments_rubric_is_array') THEN
    ALTER TABLE assignments ADD CONSTRAINT assignments_rubric_is_array
      CHECK (rubric IS NULL OR jsonb_typeof(rubric) = 'array');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'submissions_rubric_scores_is_object') THEN
    ALTER TABLE assignment_submissions ADD CONSTRAINT submissions_rubric_scores_is_object
      CHECK (rubric_scores IS NULL OR jsonb_typeof(rubric_scores) = 'object');
  END IF;
END $$;
