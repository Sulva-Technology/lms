-- Class join codes.
--
-- A lecturer shares a short code or link and a student lets themselves into
-- the class, which is how a teacher gets a room full of students in a minute
-- rather than waiting on an administrator to enrol them.
--
-- Codes live in their own table rather than on course_sections because every
-- member of a school can read course_sections: a code there would let any
-- student read the code to every class. Here only the class's lecturers and the
-- school's admins can see one. Joining never reads this table as the student;
-- the server looks the code up with the service role after rate limiting.

CREATE TABLE IF NOT EXISTS section_join_codes (
    course_section_id UUID PRIMARY KEY REFERENCES course_sections(id) ON DELETE CASCADE,
    university_id     UUID NOT NULL REFERENCES universities(id) ON DELETE CASCADE,
    code              TEXT NOT NULL,
    enabled           BOOLEAN NOT NULL DEFAULT true,
    rotated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    -- Unambiguous alphabet only (no 0/O, 1/I/L), always upper case.
    CHECK (code ~ '^[A-HJKMNP-Z2-9]{7}$')
);

CREATE UNIQUE INDEX IF NOT EXISTS section_join_codes_code_key ON section_join_codes (code);

-- 31^7 is about 27 billion codes; with rate limiting a guess is hopeless.
CREATE OR REPLACE FUNCTION generate_join_code() RETURNS TEXT AS $$
DECLARE
  alphabet CONSTANT TEXT := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  result TEXT := '';
  i INT;
BEGIN
  FOR i IN 1..7 LOOP
    result := result || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
  END LOOP;
  RETURN result;
END;
$$ LANGUAGE plpgsql VOLATILE;

-- Every section gets a code, existing ones included. A collision on the unique
-- index is astronomically unlikely; retrying keeps it impossible.
CREATE OR REPLACE FUNCTION ensure_section_join_code() RETURNS TRIGGER AS $$
DECLARE
  attempt INT := 0;
BEGIN
  LOOP
    BEGIN
      INSERT INTO section_join_codes (course_section_id, university_id, code)
      VALUES (NEW.id, NEW.university_id, generate_join_code())
      ON CONFLICT (course_section_id) DO NOTHING;
      RETURN NEW;
    EXCEPTION WHEN unique_violation THEN
      attempt := attempt + 1;
      IF attempt > 5 THEN RAISE; END IF;
    END;
  END LOOP;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS ensure_section_join_code_trigger ON course_sections;
CREATE TRIGGER ensure_section_join_code_trigger
AFTER INSERT ON course_sections
FOR EACH ROW EXECUTE FUNCTION ensure_section_join_code();

DO $$
DECLARE
  section RECORD;
BEGIN
  FOR section IN
    SELECT s.id, s.university_id FROM course_sections s
    LEFT JOIN section_join_codes c ON c.course_section_id = s.id
    WHERE c.course_section_id IS NULL
  LOOP
    INSERT INTO section_join_codes (course_section_id, university_id, code)
    VALUES (section.id, section.university_id, generate_join_code())
    ON CONFLICT DO NOTHING;
  END LOOP;
END $$;

ALTER TABLE section_join_codes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Lecturers and admins read join codes" ON section_join_codes;
CREATE POLICY "Lecturers and admins read join codes" ON section_join_codes
FOR SELECT USING (
  is_super_admin()
  OR is_university_admin(university_id)
  OR is_course_lecturer(course_section_id)
);

-- Rotating or switching a code off is a lecturer's call for their own class.
DROP POLICY IF EXISTS "Lecturers manage join codes" ON section_join_codes;
CREATE POLICY "Lecturers manage join codes" ON section_join_codes
FOR UPDATE
USING (is_university_admin(university_id) OR is_course_lecturer(course_section_id))
WITH CHECK (is_university_admin(university_id) OR is_course_lecturer(course_section_id));

GRANT SELECT, UPDATE ON public.section_join_codes TO authenticated;
GRANT ALL ON public.section_join_codes TO service_role;
