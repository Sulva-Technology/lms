-- Free classrooms.
--
-- A single teacher signs in on the platform site and gets a classroom of their
-- own: an organisation with one owner, a free plan, and the default structure
-- every course needs. This is how one teacher starts without asking anyone,
-- and how a school later finds the platform already in its staff room.
--
-- kind separates such a classroom from an institution a platform operator set
-- up. owner_id names the teacher who created it, who may add classes directly
-- (an institution assigns classes through its administrators instead).

ALTER TABLE universities ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'institution';
ALTER TABLE universities ADD COLUMN IF NOT EXISTS owner_id UUID REFERENCES profiles(id) ON DELETE SET NULL;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'universities_kind_values') THEN
    ALTER TABLE universities ADD CONSTRAINT universities_kind_values CHECK (kind IN ('institution', 'classroom'));
  END IF;
END $$;

-- One free classroom per teacher; a second sign-up returns the first.
CREATE UNIQUE INDEX IF NOT EXISTS universities_one_classroom_per_owner
  ON universities (owner_id) WHERE kind = 'classroom' AND deleted_at IS NULL;

INSERT INTO platform_plans (name, slug, description, monthly_price_cents, max_students, max_storage_gb, features, is_active)
VALUES (
  'Free classroom',
  'free-classroom',
  'One teacher, unlimited classes, up to 150 students.',
  0,
  150,
  2,
  '["Unlimited classes", "Class codes", "Assignments and quizzes", "Gradebook", "Announcements"]'::jsonb,
  true
)
ON CONFLICT (slug) DO NOTHING;
