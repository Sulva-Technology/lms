-- Assessment integrity.
--
-- Three holes, each proven against a replayed database before this migration:
--
-- 1. Any member of a school could read every quiz's answer key. The catch-all
--    "Tenant view" policy from 005 covers quiz_options, is_correct included.
-- 2. Any member could read every student's grades, by the same catch-all.
-- 3. A student could rewrite their own quiz score: "Students manage own
--    attempts" was FOR ALL, so an UPDATE setting score = 100 succeeded. The same
--    went for points_awarded on their answers.
--
-- Also adds what the new question types need: accepted answers for short
-- answers, an explanation shown after marking, and per-answer feedback.

-- ---------------------------------------------------------------------------
-- New question types.
-- ---------------------------------------------------------------------------
ALTER TABLE quiz_questions ADD COLUMN IF NOT EXISTS accepted_answers TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE quiz_questions ADD COLUMN IF NOT EXISTS explanation TEXT;
ALTER TABLE quiz_answers ADD COLUMN IF NOT EXISTS feedback TEXT;
ALTER TABLE quiz_answers ADD COLUMN IF NOT EXISTS needs_review BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE quiz_answers ADD COLUMN IF NOT EXISTS selected_option_ids UUID[] NOT NULL DEFAULT '{}';
ALTER TABLE quiz_attempts ADD COLUMN IF NOT EXISTS needs_review BOOLEAN NOT NULL DEFAULT false;

UPDATE quiz_questions SET question_type = 'multiple_choice'
WHERE question_type NOT IN ('multiple_choice', 'multi_select', 'boolean', 'short_answer', 'essay');

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'quiz_questions_type_values') THEN
    ALTER TABLE quiz_questions ADD CONSTRAINT quiz_questions_type_values
      CHECK (question_type IN ('multiple_choice', 'multi_select', 'boolean', 'short_answer', 'essay'));
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 1. Answer keys. Column privileges hide is_correct and accepted_answers from
--    the API role entirely; lecturers read keys through the server after their
--    section is checked, and scoring runs on the service role.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  cols TEXT;
BEGIN
  REVOKE SELECT ON public.quiz_options FROM authenticated, anon;
  SELECT string_agg(quote_ident(column_name), ', ') INTO cols
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'quiz_options' AND column_name <> 'is_correct';
  EXECUTE format('GRANT SELECT (%s) ON public.quiz_options TO authenticated', cols);

  REVOKE SELECT ON public.quiz_questions FROM authenticated, anon;
  SELECT string_agg(quote_ident(column_name), ', ') INTO cols
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'quiz_questions' AND column_name NOT IN ('accepted_answers', 'explanation');
  EXECUTE format('GRANT SELECT (%s) ON public.quiz_questions TO authenticated', cols);
END $$;

-- ---------------------------------------------------------------------------
-- 2. Grades are private to the student, their lecturers and administrators.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Tenant view grades" ON grades;
DROP POLICY IF EXISTS "Students, lecturers and admins read grades" ON grades;
CREATE POLICY "Students, lecturers and admins read grades" ON grades
FOR SELECT USING (
  student_id = auth.uid()
  OR is_course_lecturer((SELECT gi.course_section_id FROM grade_items gi WHERE gi.id = grades.grade_item_id))
  OR is_university_admin(university_id)
  OR is_super_admin()
);

-- ---------------------------------------------------------------------------
-- 3. Attempts and answers: students read their own; only the server writes
--    them, and lecturers update them when marking by hand.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Students manage own attempts" ON quiz_attempts;
DROP POLICY IF EXISTS "Students read own attempts" ON quiz_attempts;
CREATE POLICY "Students read own attempts" ON quiz_attempts
FOR SELECT USING (student_id = auth.uid());

DROP POLICY IF EXISTS "Lecturers mark attempts" ON quiz_attempts;
CREATE POLICY "Lecturers mark attempts" ON quiz_attempts
FOR UPDATE
USING (is_course_lecturer((SELECT q.course_section_id FROM quizzes q WHERE q.id = quiz_attempts.quiz_id)))
WITH CHECK (is_course_lecturer((SELECT q.course_section_id FROM quizzes q WHERE q.id = quiz_attempts.quiz_id)));

DROP POLICY IF EXISTS "Students manage own answers" ON quiz_answers;
DROP POLICY IF EXISTS "Students read own answers" ON quiz_answers;
CREATE POLICY "Students read own answers" ON quiz_answers
FOR SELECT USING ((SELECT a.student_id FROM quiz_attempts a WHERE a.id = quiz_answers.attempt_id) = auth.uid());

DROP POLICY IF EXISTS "Lecturers mark answers" ON quiz_answers;
CREATE POLICY "Lecturers mark answers" ON quiz_answers
FOR UPDATE
USING (is_course_lecturer((SELECT q.course_section_id FROM quizzes q JOIN quiz_attempts a ON a.quiz_id = q.id WHERE a.id = quiz_answers.attempt_id)))
WITH CHECK (is_course_lecturer((SELECT q.course_section_id FROM quizzes q JOIN quiz_attempts a ON a.quiz_id = q.id WHERE a.id = quiz_answers.attempt_id)));

-- ---------------------------------------------------------------------------
-- Submissions: a student may write their work, never their mark. The trigger
-- covers the columns the 005 and 027 policies cannot tell apart, and decides
-- lateness itself rather than trusting the client's is_late.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION guard_submission_grading() RETURNS TRIGGER AS $$
DECLARE
  section UUID;
  due TIMESTAMPTZ;
  student_fields CONSTANT TEXT[] := ARRAY['content', 'file_urls', 'file_metadata', 'status', 'submitted_at', 'is_late', 'attempt_count', 'updated_at'];
BEGIN
  -- The service role and staff are trusted; this guards API calls by students.
  IF coalesce(auth.role(), '') <> 'authenticated' THEN RETURN NEW; END IF;

  SELECT a.course_section_id, a.due_date INTO section, due FROM assignments a WHERE a.id = NEW.assignment_id;
  IF is_course_lecturer(section) OR is_university_admin(NEW.university_id) OR is_super_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.status = 'graded' THEN
    RAISE EXCEPTION 'A student cannot mark their own work as graded' USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.score IS NOT NULL OR NEW.feedback IS NOT NULL OR NEW.graded_at IS NOT NULL THEN
      RAISE EXCEPTION 'A student cannot set a mark or feedback' USING ERRCODE = '42501';
    END IF;
  ELSIF (to_jsonb(NEW) - student_fields) IS DISTINCT FROM (to_jsonb(OLD) - student_fields) THEN
    RAISE EXCEPTION 'A student can change only their own work, not its mark' USING ERRCODE = '42501';
  END IF;

  NEW.is_late := due IS NOT NULL AND coalesce(NEW.submitted_at, NOW()) > due;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS guard_submission_grading_trigger ON assignment_submissions;
CREATE TRIGGER guard_submission_grading_trigger
BEFORE INSERT OR UPDATE ON assignment_submissions
FOR EACH ROW EXECUTE FUNCTION guard_submission_grading();
