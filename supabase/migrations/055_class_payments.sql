-- Paid classes: a price on a class, and a ledger of what each student paid.
--
-- section_prices: one row per class that charges to join. Lecturers of the
-- class and the school's admins set it; nobody else reads it directly (the
-- join flow reads it on the service role).
--
-- payments: every checkout a student starts. Only the service role writes it,
-- and only after the payment provider has confirmed the money arrived (a
-- signed webhook, then a server-to-server verify). The unique reference is
-- what makes a repeated webhook or a refreshed return page harmless.

CREATE TABLE IF NOT EXISTS section_prices (
  course_section_id UUID PRIMARY KEY REFERENCES course_sections(id) ON DELETE CASCADE,
  university_id UUID NOT NULL REFERENCES universities(id) ON DELETE CASCADE,
  amount_minor BIGINT NOT NULL CHECK (amount_minor >= 100 AND amount_minor <= 100000000000),
  currency TEXT NOT NULL CHECK (currency IN ('NGN', 'GHS', 'KES', 'ZAR', 'USD', 'GBP', 'EUR')),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by UUID REFERENCES profiles(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS section_prices_school_idx ON section_prices (university_id);

ALTER TABLE section_prices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON section_prices FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON section_prices TO authenticated;
GRANT ALL ON section_prices TO service_role;

-- The school on the row must be the class's own school, or a lecturer could
-- file a price under another school's name.
DROP POLICY IF EXISTS section_prices_select ON section_prices;
CREATE POLICY section_prices_select ON section_prices FOR SELECT
  USING (is_course_lecturer(course_section_id) OR is_university_admin(university_id) OR is_super_admin());

DROP POLICY IF EXISTS section_prices_insert ON section_prices;
CREATE POLICY section_prices_insert ON section_prices FOR INSERT
  WITH CHECK (
    (is_course_lecturer(course_section_id) OR is_university_admin(university_id))
    AND university_id = (SELECT cs.university_id FROM course_sections cs WHERE cs.id = course_section_id)
  );

DROP POLICY IF EXISTS section_prices_update ON section_prices;
CREATE POLICY section_prices_update ON section_prices FOR UPDATE
  USING (is_course_lecturer(course_section_id) OR is_university_admin(university_id))
  WITH CHECK (
    (is_course_lecturer(course_section_id) OR is_university_admin(university_id))
    AND university_id = (SELECT cs.university_id FROM course_sections cs WHERE cs.id = course_section_id)
  );

DROP POLICY IF EXISTS section_prices_delete ON section_prices;
CREATE POLICY section_prices_delete ON section_prices FOR DELETE
  USING (is_course_lecturer(course_section_id) OR is_university_admin(university_id));

CREATE TABLE IF NOT EXISTS payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  university_id UUID NOT NULL REFERENCES universities(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  course_section_id UUID REFERENCES course_sections(id) ON DELETE SET NULL,
  purpose TEXT NOT NULL DEFAULT 'class_enrollment' CHECK (purpose IN ('class_enrollment')),
  provider TEXT NOT NULL CHECK (provider IN ('paystack', 'flutterwave', 'stripe')),
  reference TEXT NOT NULL UNIQUE CHECK (reference ~ '^[A-Za-z0-9.=-]{8,100}$'),
  provider_ref TEXT,
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  currency TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed')),
  checkout_url TEXT,
  failure_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  paid_at TIMESTAMPTZ,
  CHECK ((status = 'paid') = (paid_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS payments_student_idx ON payments (student_id, created_at DESC);
CREATE INDEX IF NOT EXISTS payments_section_idx ON payments (course_section_id, status);
CREATE INDEX IF NOT EXISTS payments_school_idx ON payments (university_id, created_at DESC);

ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON payments FROM anon, authenticated;
GRANT SELECT ON payments TO authenticated;
GRANT ALL ON payments TO service_role;

-- A student sees their own receipts; the class's lecturers and the school's
-- admins see who paid. No one but the service role can write.
DROP POLICY IF EXISTS payments_select ON payments;
CREATE POLICY payments_select ON payments FOR SELECT
  USING (
    student_id = auth.uid()
    OR (course_section_id IS NOT NULL AND is_course_lecturer(course_section_id))
    OR is_university_admin(university_id)
    OR is_super_admin()
  );
