-- Seed: section ...08, announcement ...18, assignment ...19,
-- lecturer 4444 teaches ...08, student 5555 is enrolled in ...08.
INSERT INTO profiles (id, first_name, last_name, email)
VALUES ('66666666-6666-6666-6666-666666666666', 'Out', 'Sider', 'outsider@example.com');
INSERT INTO memberships (user_id, university_id, role)
VALUES ('66666666-6666-6666-6666-666666666666', '00000000-0000-0000-0000-000000000001', 'student');

-- A student in the class comments under the class announcement.
SELECT pg_temp.act_as('55555555-5555-5555-5555-555555555555');
INSERT INTO announcement_comments (university_id, announcement_id, author_id, body)
VALUES ('00000000-0000-0000-0000-000000000001', 'aaaa0000-aaaa-aaaa-aaaa-aaaa00000018', '55555555-5555-5555-5555-555555555555', 'Will this be on the test?');
-- And opens a private thread on the assignment.
INSERT INTO assignment_private_comments (university_id, assignment_id, student_id, author_id, body)
VALUES ('00000000-0000-0000-0000-000000000001', 'aaaa0000-aaaa-aaaa-aaaa-aaaa00000019', '55555555-5555-5555-5555-555555555555', '55555555-5555-5555-5555-555555555555', 'I am stuck on question 3');
SELECT pg_temp.act_as(NULL);

-- The lecturer reads both and replies privately.
SELECT pg_temp.act_as('44444444-4444-4444-4444-444444444444');
SELECT pg_temp.expect((SELECT count(*) FROM announcement_comments) = 1, 'lecturer reads class comments');
SELECT pg_temp.expect((SELECT count(*) FROM assignment_private_comments) = 1, 'lecturer reads the private thread');
INSERT INTO assignment_private_comments (university_id, assignment_id, student_id, author_id, body)
VALUES ('00000000-0000-0000-0000-000000000001', 'aaaa0000-aaaa-aaaa-aaaa-aaaa00000019', '55555555-5555-5555-5555-555555555555', '44444444-4444-4444-4444-444444444444', 'Re-read section 2.');
SELECT pg_temp.act_as(NULL);

-- A student at the same school, not in the class, sees neither and cannot post.
SELECT pg_temp.act_as('66666666-6666-6666-6666-666666666666');
SELECT pg_temp.expect((SELECT count(*) FROM announcement_comments) = 0, 'outsider cannot read class comments');
SELECT pg_temp.expect((SELECT count(*) FROM assignment_private_comments) = 0, 'outsider cannot read a private thread');
DO $$ BEGIN
  INSERT INTO announcement_comments (university_id, announcement_id, author_id, body)
  VALUES ('00000000-0000-0000-0000-000000000001', 'aaaa0000-aaaa-aaaa-aaaa-aaaa00000018', '66666666-6666-6666-6666-666666666666', 'hi');
  RAISE EXCEPTION 'policy check failed: outsider commented on a class announcement';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
-- Nor can they write into someone else's private thread, or impersonate.
DO $$ BEGIN
  INSERT INTO assignment_private_comments (university_id, assignment_id, student_id, author_id, body)
  VALUES ('00000000-0000-0000-0000-000000000001', 'aaaa0000-aaaa-aaaa-aaaa-aaaa00000019', '55555555-5555-5555-5555-555555555555', '66666666-6666-6666-6666-666666666666', 'hi');
  RAISE EXCEPTION 'policy check failed: outsider wrote into a private thread';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
SELECT pg_temp.act_as(NULL);

-- The student cannot post as the lecturer.
SELECT pg_temp.act_as('55555555-5555-5555-5555-555555555555');
DO $$ BEGIN
  INSERT INTO assignment_private_comments (university_id, assignment_id, student_id, author_id, body)
  VALUES ('00000000-0000-0000-0000-000000000001', 'aaaa0000-aaaa-aaaa-aaaa-aaaa00000019', '55555555-5555-5555-5555-555555555555', '44444444-4444-4444-4444-444444444444', 'forged');
  RAISE EXCEPTION 'policy check failed: student forged a lecturer comment';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
SELECT pg_temp.expect((SELECT count(*) FROM assignment_private_comments) = 2, 'student sees both sides of their thread');
SELECT pg_temp.act_as(NULL);
