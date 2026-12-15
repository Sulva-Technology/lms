-- The lecturer banks a question with its key; a student can never see it.
SELECT pg_temp.act_as('44444444-4444-4444-4444-444444444444');
INSERT INTO question_bank (university_id, owner_id, question_text, question_type, options)
VALUES ('00000000-0000-0000-0000-000000000001', '44444444-4444-4444-4444-444444444444', 'What is 2 + 2?', 'multiple_choice',
        '[{"text":"4","isCorrect":true},{"text":"5","isCorrect":false}]');
SELECT pg_temp.expect((SELECT count(*) FROM question_bank) = 1, 'a lecturer reads their own bank');
SELECT pg_temp.act_as(NULL);

SELECT pg_temp.act_as('55555555-5555-5555-5555-555555555555');
SELECT pg_temp.expect((SELECT count(*) FROM question_bank) = 0, 'a student cannot read the bank');
DO $$ BEGIN
  INSERT INTO question_bank (university_id, owner_id, question_text, question_type)
  VALUES ('00000000-0000-0000-0000-000000000001', '55555555-5555-5555-5555-555555555555', 'Sneaky?', 'essay');
  RAISE EXCEPTION 'policy check failed: a student wrote to the bank';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
SELECT pg_temp.act_as(NULL);

-- An unshared entry stays private from other staff; sharing opens it to them.
INSERT INTO profiles (id, first_name, last_name, email) VALUES ('88888888-8888-8888-8888-888888888888', 'Co', 'Lecturer', 'co@x.com');
INSERT INTO memberships (user_id, university_id, role) VALUES ('88888888-8888-8888-8888-888888888888', '00000000-0000-0000-0000-000000000001', 'lecturer');
SELECT pg_temp.act_as('88888888-8888-8888-8888-888888888888');
SELECT pg_temp.expect((SELECT count(*) FROM question_bank) = 0, 'another lecturer cannot read an unshared entry');
SELECT pg_temp.act_as(NULL);
UPDATE question_bank SET shared = true;
SELECT pg_temp.act_as('88888888-8888-8888-8888-888888888888');
SELECT pg_temp.expect((SELECT count(*) FROM question_bank) = 1, 'a colleague reads a shared entry');
UPDATE question_bank SET question_text = 'Hijacked';
SELECT pg_temp.act_as(NULL);
SELECT pg_temp.expect((SELECT question_text FROM question_bank LIMIT 1) = 'What is 2 + 2?', 'a colleague cannot edit someone else''s entry');

-- A student cannot award themselves rubric marks.
UPDATE assignment_submissions SET status = 'submitted', score = NULL WHERE student_id = '55555555-5555-5555-5555-555555555555';
SELECT pg_temp.act_as('55555555-5555-5555-5555-555555555555');
DO $$ BEGIN
  UPDATE assignment_submissions SET rubric_scores = '{"c1":{"points":10}}' WHERE student_id = '55555555-5555-5555-5555-555555555555';
  RAISE EXCEPTION 'policy check failed: a student wrote their own rubric marks';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
SELECT pg_temp.act_as(NULL);
