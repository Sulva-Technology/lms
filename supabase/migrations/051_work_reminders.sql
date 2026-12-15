-- Due-date reminders.
--
-- A ledger of who has been nudged about which piece of work. The primary key
-- makes a reminder idempotent: the job claims a row before it notifies, so a
-- retried or overlapping run can never send the same student the same nudge
-- twice. Lecturer "nudge" clicks are recorded here too, which is what limits
-- them to one per student per day.
--
-- Only the service role writes it. Lecturers may read the rows for their own
-- sections so the missing-work page can show "nudged 3h ago".

CREATE TABLE IF NOT EXISTS work_reminders (
  university_id UUID NOT NULL REFERENCES universities(id) ON DELETE CASCADE,
  work_kind TEXT NOT NULL CHECK (work_kind IN ('assignment', 'quiz')),
  work_id UUID NOT NULL,
  student_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  -- 'due_soon' from the job; 'nudge:YYYY-MM-DD' from a lecturer.
  reason TEXT NOT NULL CHECK (reason = 'due_soon' OR reason ~ '^nudge:\d{4}-\d{2}-\d{2}$'),
  course_section_id UUID NOT NULL REFERENCES course_sections(id) ON DELETE CASCADE,
  sent_by UUID REFERENCES profiles(id) ON DELETE SET NULL,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (work_kind, work_id, student_id, reason)
);

CREATE INDEX IF NOT EXISTS work_reminders_section_idx ON work_reminders (course_section_id, sent_at DESC);

ALTER TABLE work_reminders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Lecturers read reminders for their sections" ON work_reminders;
CREATE POLICY "Lecturers read reminders for their sections" ON work_reminders
  FOR SELECT USING (
    is_course_lecturer(course_section_id)
    OR is_university_admin(university_id)
    OR is_super_admin()
  );

DROP POLICY IF EXISTS "Students read their own reminders" ON work_reminders;
CREATE POLICY "Students read their own reminders" ON work_reminders
  FOR SELECT USING (student_id = auth.uid());

-- 026 only granted the tables that existed then.
GRANT SELECT ON work_reminders TO authenticated;
GRANT ALL ON work_reminders TO service_role;
