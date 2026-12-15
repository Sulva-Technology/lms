-- Student 5555 is in the seed school; 9999 is another student there.
INSERT INTO profiles (id, first_name, last_name, email)
VALUES ('99999999-9999-9999-9999-999999999990', 'Nosy', 'Classmate', 'nosy@example.com');
INSERT INTO memberships (user_id, university_id, role)
VALUES ('99999999-9999-9999-9999-999999999990', '00000000-0000-0000-0000-000000000001', 'student');

INSERT INTO contact_channels (user_id, phone_e164, verified_at, sms_opt_in, verify_code_hash)
VALUES ('55555555-5555-5555-5555-555555555555', '+2348012345678', now(), true, 'secret-hash');
INSERT INTO guardians (university_id, student_id, name, email, confirm_token, unsubscribe_token)
VALUES ('00000000-0000-0000-0000-000000000001', '55555555-5555-5555-5555-555555555555', 'Mrs Obi', 'mum@example.com', 'confirm-secret', 'unsub-secret');

-- The owner reads their number and guardian, but never codes or tokens.
SELECT pg_temp.act_as('55555555-5555-5555-5555-555555555555');
SELECT pg_temp.expect((SELECT phone_e164 FROM contact_channels) = '+2348012345678', 'a student reads their own phone');
SELECT pg_temp.expect((SELECT count(*) FROM guardians) = 1, 'a student reads their own guardians');
DO $$ BEGIN
  PERFORM verify_code_hash FROM contact_channels;
  RAISE EXCEPTION 'policy check failed: a student read their verification code hash';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
DO $$ BEGIN
  PERFORM confirm_token FROM guardians;
  RAISE EXCEPTION 'policy check failed: a student read a guardian confirm token';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
-- Nor can they mark their own number verified or a guardian confirmed.
DO $$ BEGIN
  UPDATE contact_channels SET verified_at = now();
  RAISE EXCEPTION 'policy check failed: a student verified their own number';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
DO $$ BEGIN
  INSERT INTO guardians (university_id, student_id, name, email, status, confirm_token, unsubscribe_token)
  VALUES ('00000000-0000-0000-0000-000000000001', '55555555-5555-5555-5555-555555555555', 'X', 'x@example.com', 'active', 'a', 'b');
  RAISE EXCEPTION 'policy check failed: a student created an already-confirmed guardian';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
SELECT pg_temp.act_as(NULL);

-- A classmate sees neither the number nor the guardian.
SELECT pg_temp.act_as('99999999-9999-9999-9999-999999999990');
SELECT pg_temp.expect((SELECT count(*) FROM contact_channels) = 0, 'a classmate cannot read another student''s phone');
SELECT pg_temp.expect((SELECT count(*) FROM guardians) = 0, 'a classmate cannot read another student''s guardians');
SELECT pg_temp.act_as(NULL);

-- The digest ledger: written by the service role, read by the school admin only.
INSERT INTO guardian_digests (guardian_id, week_start, channels)
SELECT id, DATE '2026-12-14', ARRAY['email'] FROM guardians LIMIT 1;
SELECT pg_temp.act_as('55555555-5555-5555-5555-555555555555');
SELECT pg_temp.expect((SELECT count(*) FROM guardian_digests) = 0, 'a student cannot read the digest ledger');
DO $$ BEGIN
  INSERT INTO guardian_digests (guardian_id, week_start) SELECT id, DATE '2026-12-21' FROM guardians LIMIT 1;
  RAISE EXCEPTION 'policy check failed: a student wrote to the digest ledger';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
SELECT pg_temp.act_as(NULL);

-- The school admin can see who receives summaries, and what was sent.
SELECT pg_temp.act_as('22222222-2222-2222-2222-222222222222');
SELECT pg_temp.expect((SELECT count(*) FROM guardians) = 1, 'the school admin reads guardians');
SELECT pg_temp.expect((SELECT count(*) FROM guardian_digests) = 1, 'the school admin reads the digest ledger');
SELECT pg_temp.act_as(NULL);

-- Bad numbers never reach a provider.
DO $$ BEGIN
  INSERT INTO contact_channels (user_id, phone_e164) VALUES ('99999999-9999-9999-9999-999999999990', '08012345678');
  RAISE EXCEPTION 'policy check failed: a non-E.164 number was stored';
EXCEPTION WHEN check_violation THEN NULL;
END $$;
