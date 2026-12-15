-- Text messages and guardian summaries.
--
-- contact_channels: a person's phone number, verified by a one-time code
-- before anything is texted to it, and their opt-ins. Kept out of profiles
-- because classmates can read profiles; only the owner reads this row.
--
-- guardians: people a student chose to receive a weekly summary. Nothing is
-- sent until the guardian confirms from the email (double opt-in), texts only
-- if they also opt in, and every message carries an unsubscribe link. Tokens
-- and code hashes are readable only by the service role.

CREATE TABLE IF NOT EXISTS contact_channels (
  user_id UUID PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
  phone_e164 TEXT CHECK (phone_e164 IS NULL OR phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  verified_at TIMESTAMPTZ,
  sms_opt_in BOOLEAN NOT NULL DEFAULT false,
  whatsapp_opt_in BOOLEAN NOT NULL DEFAULT false,
  verify_code_hash TEXT,
  verify_expires_at TIMESTAMPTZ,
  verify_attempts INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE contact_channels ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "People read their own contact channels" ON contact_channels;
CREATE POLICY "People read their own contact channels" ON contact_channels
  FOR SELECT USING (user_id = auth.uid());

REVOKE ALL ON contact_channels FROM anon, authenticated;
GRANT SELECT (user_id, phone_e164, verified_at, sms_opt_in, whatsapp_opt_in, updated_at) ON contact_channels TO authenticated;
GRANT ALL ON contact_channels TO service_role;

CREATE TABLE IF NOT EXISTS guardians (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  university_id UUID NOT NULL REFERENCES universities(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  email TEXT NOT NULL CHECK (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone_e164 TEXT CHECK (phone_e164 IS NULL OR phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  relationship TEXT CHECK (relationship IS NULL OR char_length(relationship) <= 40),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'revoked')),
  sms_opt_in BOOLEAN NOT NULL DEFAULT false,
  confirm_token TEXT NOT NULL,
  unsubscribe_token TEXT NOT NULL,
  invited_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  confirmed_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_by UUID REFERENCES profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- One live invitation per guardian email per student.
CREATE UNIQUE INDEX IF NOT EXISTS guardians_student_email_idx
  ON guardians (student_id, lower(email)) WHERE status <> 'revoked';
CREATE UNIQUE INDEX IF NOT EXISTS guardians_confirm_token_idx ON guardians (confirm_token);
CREATE UNIQUE INDEX IF NOT EXISTS guardians_unsubscribe_token_idx ON guardians (unsubscribe_token);
CREATE INDEX IF NOT EXISTS guardians_active_idx ON guardians (university_id) WHERE status = 'active';

ALTER TABLE guardians ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Students read their guardians" ON guardians;
CREATE POLICY "Students read their guardians" ON guardians
  FOR SELECT USING (student_id = auth.uid() OR is_university_admin(university_id) OR is_super_admin());

REVOKE ALL ON guardians FROM anon, authenticated;
GRANT SELECT (id, university_id, student_id, name, email, phone_e164, relationship, status, sms_opt_in,
              invited_at, confirmed_at, revoked_at, created_at) ON guardians TO authenticated;
GRANT ALL ON guardians TO service_role;

-- One summary per guardian per week, however often the job runs.
CREATE TABLE IF NOT EXISTS guardian_digests (
  guardian_id UUID NOT NULL REFERENCES guardians(id) ON DELETE CASCADE,
  week_start DATE NOT NULL,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  channels TEXT[] NOT NULL DEFAULT '{}',
  PRIMARY KEY (guardian_id, week_start)
);

ALTER TABLE guardian_digests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON guardian_digests FROM anon, authenticated;
GRANT ALL ON guardian_digests TO service_role;
-- Only the service role writes the ledger; school admins can read it to answer
-- "did my parent get last week's summary?".
GRANT SELECT ON guardian_digests TO authenticated;
DROP POLICY IF EXISTS guardian_digests_admin_select ON guardian_digests;
CREATE POLICY guardian_digests_admin_select ON guardian_digests FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM guardians g
    WHERE g.id = guardian_digests.guardian_id
      AND (is_university_admin(g.university_id) OR is_super_admin())
  ));
