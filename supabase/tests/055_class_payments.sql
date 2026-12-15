-- Seed: section ...08 taught by lecturer 4444, student 5555 enrolled; admin 2222.
INSERT INTO universities (id, name, subdomain, domain)
VALUES ('00000000-0000-0000-0000-000000000099', 'Other School', 'other-pay', 'other-pay.edu')
ON CONFLICT DO NOTHING;

INSERT INTO payments (university_id, student_id, course_section_id, provider, reference, amount_minor, currency, status, paid_at)
VALUES ('00000000-0000-0000-0000-000000000001', '55555555-5555-5555-5555-555555555555', 'aaaa0000-aaaa-aaaa-aaaa-aaaa00000008',
        'paystack', 'sulva-test-0001', 500000, 'NGN', 'paid', NOW());

-- The same reference can never be recorded twice: that is what makes a
-- repeated webhook harmless.
DO $$ BEGIN
  INSERT INTO payments (university_id, student_id, provider, reference, amount_minor, currency)
  VALUES ('00000000-0000-0000-0000-000000000001', '55555555-5555-5555-5555-555555555555', 'paystack', 'sulva-test-0001', 1, 'NGN');
  RAISE EXCEPTION 'policy check failed: a duplicate payment reference was accepted';
EXCEPTION WHEN unique_violation THEN NULL;
END $$;

-- A paid row must carry the time it was paid.
DO $$ BEGIN
  INSERT INTO payments (university_id, student_id, provider, reference, amount_minor, currency, status)
  VALUES ('00000000-0000-0000-0000-000000000001', '55555555-5555-5555-5555-555555555555', 'stripe', 'sulva-test-0002', 100, 'USD', 'paid');
  RAISE EXCEPTION 'policy check failed: a paid payment without paid_at was accepted';
EXCEPTION WHEN check_violation THEN NULL;
END $$;

-- The lecturer prices their own class, under their own school only.
SELECT pg_temp.act_as('44444444-4444-4444-4444-444444444444');
INSERT INTO section_prices (course_section_id, university_id, amount_minor, currency)
VALUES ('aaaa0000-aaaa-aaaa-aaaa-aaaa00000008', '00000000-0000-0000-0000-000000000001', 500000, 'NGN');
SELECT pg_temp.expect((SELECT count(*) FROM section_prices) = 1, 'a lecturer reads the price they set');
SELECT pg_temp.expect((SELECT count(*) FROM payments) = 1, 'a lecturer sees who paid for their class');
UPDATE section_prices SET amount_minor = 750000 WHERE course_section_id = 'aaaa0000-aaaa-aaaa-aaaa-aaaa00000008';
SELECT pg_temp.expect((SELECT amount_minor FROM section_prices) = 750000, 'a lecturer changes their class price');
DO $$ BEGIN
  UPDATE section_prices SET university_id = '00000000-0000-0000-0000-000000000099';
  RAISE EXCEPTION 'policy check failed: a price moved to another school';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
DO $$ BEGIN
  INSERT INTO payments (university_id, student_id, provider, reference, amount_minor, currency)
  VALUES ('00000000-0000-0000-0000-000000000001', '55555555-5555-5555-5555-555555555555', 'paystack', 'sulva-test-0003', 1, 'NGN');
  RAISE EXCEPTION 'policy check failed: a lecturer recorded a payment';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
SELECT pg_temp.act_as(NULL);

-- A student sees their own receipt but cannot mark anything paid or set prices.
SELECT pg_temp.act_as('55555555-5555-5555-5555-555555555555');
SELECT pg_temp.expect((SELECT count(*) FROM payments) = 1, 'a student sees their own payment');
SELECT pg_temp.expect((SELECT count(*) FROM section_prices) = 0, 'a student cannot read class prices directly');
DO $$ BEGIN
  UPDATE payments SET status = 'paid', paid_at = NOW();
  RAISE EXCEPTION 'policy check failed: a student updated a payment';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
DO $$ BEGIN
  INSERT INTO section_prices (course_section_id, university_id, amount_minor, currency)
  VALUES ('aaaa0000-aaaa-aaaa-aaaa-aaaa00000008', '00000000-0000-0000-0000-000000000001', 100, 'NGN');
  RAISE EXCEPTION 'policy check failed: a student set a class price';
EXCEPTION WHEN insufficient_privilege OR unique_violation THEN NULL;
END $$;
SELECT pg_temp.act_as(NULL);

-- The school admin sees every payment at the school.
SELECT pg_temp.act_as('22222222-2222-2222-2222-222222222222');
SELECT pg_temp.expect((SELECT count(*) FROM payments) = 1, 'the school admin reads payments');
SELECT pg_temp.expect((SELECT count(*) FROM section_prices) = 1, 'the school admin reads class prices');
SELECT pg_temp.act_as(NULL);

-- Prices are whole amounts in a supported currency, never below 1.00.
DO $$ BEGIN
  INSERT INTO section_prices (course_section_id, university_id, amount_minor, currency)
  VALUES ('aaaa0000-aaaa-aaaa-aaaa-aaaa00000008', '00000000-0000-0000-0000-000000000001', 50, 'NGN')
  ON CONFLICT (course_section_id) DO UPDATE SET amount_minor = EXCLUDED.amount_minor;
  RAISE EXCEPTION 'policy check failed: a price below 1.00 was accepted';
EXCEPTION WHEN check_violation THEN NULL;
END $$;
