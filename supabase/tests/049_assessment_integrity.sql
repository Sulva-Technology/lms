INSERT INTO profiles (id, first_name, last_name, email) VALUES ('77777777-7777-7777-7777-777777777777','Other','Kid','o@x.com');
INSERT INTO memberships (user_id, university_id, role) VALUES ('77777777-7777-7777-7777-777777777777','00000000-0000-0000-0000-000000000001','student');

-- 1. Answer keys are invisible to students...
SELECT pg_temp.act_as('55555555-5555-5555-5555-555555555555');
DO $$ BEGIN
  PERFORM is_correct FROM quiz_options;
  RAISE EXCEPTION 'policy check failed: a student read is_correct';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
DO $$ BEGIN
  PERFORM accepted_answers FROM quiz_questions;
  RAISE EXCEPTION 'policy check failed: a student read accepted answers';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
-- ...while the option text a quiz needs is still readable.
SELECT pg_temp.expect((SELECT count(option_text) FROM quiz_options) > 0, 'students still read option text');
SELECT pg_temp.act_as(NULL);

-- 2. Grades are private.
SELECT pg_temp.act_as('77777777-7777-7777-7777-777777777777');
SELECT pg_temp.expect((SELECT count(*) FROM grades) = 0, 'a student cannot read another student''s grades');
SELECT pg_temp.act_as(NULL);
SELECT pg_temp.act_as('55555555-5555-5555-5555-555555555555');
SELECT pg_temp.expect((SELECT count(*) FROM grades) >= 1, 'a student reads their own grades');
SELECT pg_temp.act_as(NULL);
SELECT pg_temp.act_as('44444444-4444-4444-4444-444444444444');
SELECT pg_temp.expect((SELECT count(*) FROM grades) >= 1, 'the lecturer reads their class grades');
SELECT pg_temp.act_as(NULL);

-- 3. A student cannot create or rescore an attempt.
INSERT INTO quiz_attempts (id, university_id, quiz_id, student_id, status, score)
SELECT 'bbbb0000-bbbb-bbbb-bbbb-bbbb00000001', university_id, id, '55555555-5555-5555-5555-555555555555', 'completed', 2 FROM quizzes LIMIT 1;
SELECT pg_temp.act_as('55555555-5555-5555-5555-555555555555');
UPDATE quiz_attempts SET score = 100 WHERE id = 'bbbb0000-bbbb-bbbb-bbbb-bbbb00000001';
DO $$ BEGIN
  INSERT INTO quiz_attempts (university_id, quiz_id, student_id, status, score)
  SELECT university_id, id, '55555555-5555-5555-5555-555555555555', 'completed', 100 FROM quizzes LIMIT 1;
  RAISE EXCEPTION 'policy check failed: a student created their own scored attempt';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
SELECT pg_temp.expect((SELECT count(*) FROM quiz_attempts) = 1, 'a student still reads their own attempt');
SELECT pg_temp.act_as(NULL);
SELECT pg_temp.expect((SELECT score FROM quiz_attempts WHERE id = 'bbbb0000-bbbb-bbbb-bbbb-bbbb00000001') = 2, 'a student cannot rescore their attempt');

-- The lecturer can mark it.
SELECT pg_temp.act_as('44444444-4444-4444-4444-444444444444');
UPDATE quiz_attempts SET score = 3 WHERE id = 'bbbb0000-bbbb-bbbb-bbbb-bbbb00000001';
SELECT pg_temp.act_as(NULL);
SELECT pg_temp.expect((SELECT score FROM quiz_attempts WHERE id = 'bbbb0000-bbbb-bbbb-bbbb-bbbb00000001') = 3, 'the lecturer marks an attempt');

-- Submissions: a student writes work, never a mark.
UPDATE assignment_submissions SET status = 'submitted', score = NULL, feedback = NULL WHERE student_id = '55555555-5555-5555-5555-555555555555';
SELECT pg_temp.act_as('55555555-5555-5555-5555-555555555555');
UPDATE assignment_submissions SET content = 'Revised answer' WHERE student_id = '55555555-5555-5555-5555-555555555555';
DO $$ BEGIN
  UPDATE assignment_submissions SET score = 99 WHERE student_id = '55555555-5555-5555-5555-555555555555';
  RAISE EXCEPTION 'policy check failed: a student set their own score';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
SELECT pg_temp.act_as(NULL);
SELECT pg_temp.expect(
  (SELECT content = 'Revised answer' AND score IS NULL FROM assignment_submissions WHERE student_id = '55555555-5555-5555-5555-555555555555' LIMIT 1),
  'a student revises their work but not its mark');
