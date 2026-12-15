-- Seed: section ...08 taught by lecturer 4444, student 5555 enrolled; assignment ...19.
INSERT INTO profiles (id, first_name, last_name, email)
VALUES ('99999999-9999-9999-9999-999999999999', 'Other', 'Student', 'other-student@example.com');
INSERT INTO memberships (user_id, university_id, role)
VALUES ('99999999-9999-9999-9999-999999999999', '00000000-0000-0000-0000-000000000001', 'student');

-- The job writes as the service role.
INSERT INTO work_reminders (university_id, work_kind, work_id, student_id, reason, course_section_id)
VALUES
  ('00000000-0000-0000-0000-000000000001', 'assignment', 'aaaa0000-aaaa-aaaa-aaaa-aaaa00000019', '55555555-5555-5555-5555-555555555555', 'due_soon', 'aaaa0000-aaaa-aaaa-aaaa-aaaa00000008'),
  ('00000000-0000-0000-0000-000000000001', 'assignment', 'aaaa0000-aaaa-aaaa-aaaa-aaaa00000019', '99999999-9999-9999-9999-999999999999', 'due_soon', 'aaaa0000-aaaa-aaaa-aaaa-aaaa00000008');

-- The ledger refuses a second identical reminder.
DO $$ BEGIN
  INSERT INTO work_reminders (university_id, work_kind, work_id, student_id, reason, course_section_id)
  VALUES ('00000000-0000-0000-0000-000000000001', 'assignment', 'aaaa0000-aaaa-aaaa-aaaa-aaaa00000019', '55555555-5555-5555-5555-555555555555', 'due_soon', 'aaaa0000-aaaa-aaaa-aaaa-aaaa00000008');
  RAISE EXCEPTION 'policy check failed: a duplicate reminder was accepted';
EXCEPTION WHEN unique_violation THEN NULL;
END $$;

-- Only due_soon and dated nudges are valid reasons.
DO $$ BEGIN
  INSERT INTO work_reminders (university_id, work_kind, work_id, student_id, reason, course_section_id)
  VALUES ('00000000-0000-0000-0000-000000000001', 'assignment', 'aaaa0000-aaaa-aaaa-aaaa-aaaa00000019', '55555555-5555-5555-5555-555555555555', 'spam', 'aaaa0000-aaaa-aaaa-aaaa-aaaa00000008');
  RAISE EXCEPTION 'policy check failed: a free-text reason was accepted';
EXCEPTION WHEN check_violation THEN NULL;
END $$;

SELECT pg_temp.act_as('55555555-5555-5555-5555-555555555555');
SELECT pg_temp.expect((SELECT count(*) FROM work_reminders) = 1, 'a student sees only their own reminders');
DO $$ BEGIN
  INSERT INTO work_reminders (university_id, work_kind, work_id, student_id, reason, course_section_id)
  VALUES ('00000000-0000-0000-0000-000000000001', 'quiz', 'aaaa0000-aaaa-aaaa-aaaa-aaaa00000019', '55555555-5555-5555-5555-555555555555', 'due_soon', 'aaaa0000-aaaa-aaaa-aaaa-aaaa00000008');
  RAISE EXCEPTION 'policy check failed: a student wrote a reminder';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
SELECT pg_temp.act_as(NULL);

SELECT pg_temp.act_as('44444444-4444-4444-4444-444444444444');
SELECT pg_temp.expect((SELECT count(*) FROM work_reminders) = 2, 'the lecturer sees reminders for their section');
DO $$ BEGIN
  DELETE FROM work_reminders;
  IF (SELECT count(*) FROM work_reminders) < 2 THEN
    RAISE EXCEPTION 'policy check failed: a lecturer erased the reminder ledger';
  END IF;
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
SELECT pg_temp.act_as(NULL);
