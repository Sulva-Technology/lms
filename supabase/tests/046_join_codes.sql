-- Seed people: 2222 admin, 4444 lecturer of section 8888..., 5555 student.
SELECT pg_temp.expect(
  (SELECT count(*) FROM section_join_codes) = (SELECT count(*) FROM course_sections),
  'every section has a join code');

SELECT pg_temp.expect(
  (SELECT bool_and(code ~ '^[A-HJKMNP-Z2-9]{7}$') FROM section_join_codes),
  'codes use the unambiguous alphabet');

SELECT pg_temp.act_as('55555555-5555-5555-5555-555555555555');
SELECT pg_temp.expect((SELECT count(*) FROM section_join_codes) = 0, 'a student cannot read any join code');
UPDATE section_join_codes SET enabled = false;
SELECT pg_temp.act_as(NULL);
SELECT pg_temp.expect((SELECT bool_and(enabled) FROM section_join_codes), 'a student cannot switch a code off');

SELECT pg_temp.act_as('44444444-4444-4444-4444-444444444444');
SELECT pg_temp.expect((SELECT count(*) FROM section_join_codes) >= 1, 'a lecturer reads the code for their class');
SELECT pg_temp.act_as(NULL);

SELECT pg_temp.act_as('22222222-2222-2222-2222-222222222222');
SELECT pg_temp.expect(
  (SELECT count(*) FROM section_join_codes) = (SELECT count(*) FROM course_sections WHERE university_id = '00000000-0000-0000-0000-000000000001'),
  'a school admin reads every code at their school');
SELECT pg_temp.act_as(NULL);
