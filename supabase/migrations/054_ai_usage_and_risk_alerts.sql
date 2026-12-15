-- AI drafting usage, and the weekly at-risk alert ledger.
--
-- ai_usage records every call to the assistant (tokens in and out, by school,
-- person and feature). It is what caps a school's daily use and what any
-- future AI billing is built on. Only the service role writes it.
--
-- risk_alerts records which students a lecturer was told about each week, so
-- a re-run of the Monday job never repeats an alert.

CREATE TABLE IF NOT EXISTS ai_usage (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  university_id UUID NOT NULL REFERENCES universities(id) ON DELETE CASCADE,
  user_id UUID REFERENCES profiles(id) ON DELETE SET NULL,
  feature TEXT NOT NULL CHECK (feature IN ('quiz_draft', 'grading_feedback', 'answer_marking')),
  model TEXT NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens INTEGER NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ai_usage_school_day_idx ON ai_usage (university_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ai_usage_user_idx ON ai_usage (user_id, created_at DESC);

ALTER TABLE ai_usage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ai_usage FROM anon, authenticated;
GRANT SELECT ON ai_usage TO authenticated;
GRANT ALL ON ai_usage TO service_role;

DROP POLICY IF EXISTS ai_usage_select ON ai_usage;
CREATE POLICY ai_usage_select ON ai_usage FOR SELECT
  USING (user_id = auth.uid() OR is_university_admin(university_id) OR is_super_admin());

CREATE TABLE IF NOT EXISTS risk_alerts (
  university_id UUID NOT NULL REFERENCES universities(id) ON DELETE CASCADE,
  course_section_id UUID NOT NULL REFERENCES course_sections(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  week_start DATE NOT NULL,
  points INTEGER NOT NULL DEFAULT 0,
  reasons JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(reasons) = 'array'),
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (course_section_id, student_id, week_start)
);
CREATE INDEX IF NOT EXISTS risk_alerts_school_week_idx ON risk_alerts (university_id, week_start DESC);

ALTER TABLE risk_alerts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON risk_alerts FROM anon, authenticated;
GRANT SELECT ON risk_alerts TO authenticated;
GRANT ALL ON risk_alerts TO service_role;

-- Lecturers and admins see the history; students are never shown a label.
DROP POLICY IF EXISTS risk_alerts_select ON risk_alerts;
CREATE POLICY risk_alerts_select ON risk_alerts FOR SELECT
  USING (is_course_lecturer(course_section_id) OR is_university_admin(university_id) OR is_super_admin());
