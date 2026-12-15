-- Seed: section ...08 taught by lecturer 4444, student 5555 enrolled; admin 2222.
INSERT INTO ai_usage (university_id, user_id, feature, model, input_tokens, output_tokens)
VALUES
  ('00000000-0000-0000-0000-000000000001', '44444444-4444-4444-4444-444444444444', 'quiz_draft', 'claude-opus-5-5', 1200, 900),
  ('00000000-0000-0000-0000-000000000001', '33333333-3333-3333-3333-333333333333', 'grading_feedback', 'claude-opus-5-5', 800, 400);

INSERT INTO risk_alerts (university_id, course_section_id, student_id, week_start, points, reasons)
VALUES ('00000000-0000-0000-0000-000000000001', 'aaaa0000-aaaa-aaaa-aaaa-aaaa00000008', '55555555-5555-5555-5555-555555555555', DATE '2026-12-14', 6, '["3 pieces of work missing"]');

-- The weekly ledger refuses a second alert for the same student and week.
DO $$ BEGIN
  INSERT INTO risk_alerts (university_id, course_section_id, student_id, week_start)
  VALUES ('00000000-0000-0000-0000-000000000001', 'aaaa0000-aaaa-aaaa-aaaa-aaaa00000008', '55555555-5555-5555-5555-555555555555', DATE '2026-12-14');
  RAISE EXCEPTION 'policy check failed: a duplicate risk alert was accepted';
EXCEPTION WHEN unique_violation THEN NULL;
END $$;

-- A lecturer sees their own usage and their own classes' alerts.
SELECT pg_temp.act_as('44444444-4444-4444-4444-444444444444');
SELECT pg_temp.expect((SELECT count(*) FROM ai_usage) = 1, 'a lecturer sees only their own AI usage');
SELECT pg_temp.expect((SELECT count(*) FROM risk_alerts) = 1, 'a lecturer sees alerts for their class');
DO $$ BEGIN
  INSERT INTO ai_usage (university_id, user_id, feature, model) VALUES ('00000000-0000-0000-0000-000000000001', '44444444-4444-4444-4444-444444444444', 'quiz_draft', 'x');
  RAISE EXCEPTION 'policy check failed: a lecturer wrote their own usage row';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
DO $$ BEGIN
  DELETE FROM ai_usage;
  RAISE EXCEPTION 'policy check failed: a lecturer erased usage';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
SELECT pg_temp.act_as(NULL);

-- A student is never shown a risk label, not even their own.
SELECT pg_temp.act_as('55555555-5555-5555-5555-555555555555');
SELECT pg_temp.expect((SELECT count(*) FROM risk_alerts) = 0, 'a student cannot read risk alerts');
SELECT pg_temp.expect((SELECT count(*) FROM ai_usage) = 0, 'a student sees no AI usage');
SELECT pg_temp.act_as(NULL);

-- The school admin sees all of the school's usage, for capping and billing.
SELECT pg_temp.act_as('22222222-2222-2222-2222-222222222222');
SELECT pg_temp.expect((SELECT count(*) FROM ai_usage) = 2, 'the school admin reads all AI usage');
SELECT pg_temp.expect((SELECT count(*) FROM risk_alerts) = 1, 'the school admin reads risk alerts');
SELECT pg_temp.act_as(NULL);

-- Unknown features never reach the ledger.
DO $$ BEGIN
  INSERT INTO ai_usage (university_id, feature, model) VALUES ('00000000-0000-0000-0000-000000000001', 'chat', 'x');
  RAISE EXCEPTION 'policy check failed: an unknown AI feature was recorded';
EXCEPTION WHEN check_violation THEN NULL;
END $$;
