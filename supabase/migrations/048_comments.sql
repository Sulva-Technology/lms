-- Comments.
--
-- Two conversations that a classroom runs on and this platform lacked:
--
-- 1. Class comments under an announcement, visible to everyone in the class.
-- 2. Private comments on an assignment: one thread per student, seen only by
--    that student and the class's lecturers. It exists before anything is
--    turned in, because "I don't understand question 3" comes first.

CREATE OR REPLACE FUNCTION announcement_section(check_announcement_id UUID)
RETURNS UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT course_section_id FROM announcements WHERE id = check_announcement_id;
$$;

CREATE OR REPLACE FUNCTION assignment_section(check_assignment_id UUID)
RETURNS UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT course_section_id FROM assignments WHERE id = check_assignment_id;
$$;

-- Who may take part under an announcement: everyone in its class, or everyone
-- at the school for a school-wide one; staff and admins always.
CREATE OR REPLACE FUNCTION can_join_announcement(check_announcement_id UUID, check_uni_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN announcement_section(check_announcement_id) IS NULL THEN is_member_of(check_uni_id)
    ELSE is_section_member(announcement_section(check_announcement_id)) OR is_staff_in(check_uni_id)
  END;
$$;

CREATE TABLE IF NOT EXISTS announcement_comments (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    university_id   UUID NOT NULL REFERENCES universities(id) ON DELETE CASCADE,
    announcement_id UUID NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
    author_id       UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    body            TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at      TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS announcement_comments_thread_idx
  ON announcement_comments (announcement_id, created_at) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS assignment_private_comments (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    university_id UUID NOT NULL REFERENCES universities(id) ON DELETE CASCADE,
    assignment_id UUID NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
    -- The student whose thread this is; the author may be them or a lecturer.
    student_id    UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    author_id     UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    body          TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at    TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS assignment_private_comments_thread_idx
  ON assignment_private_comments (assignment_id, student_id, created_at) WHERE deleted_at IS NULL;

ALTER TABLE announcement_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE assignment_private_comments ENABLE ROW LEVEL SECURITY;

-- Class comments ------------------------------------------------------------
DROP POLICY IF EXISTS "Class members read announcement comments" ON announcement_comments;
CREATE POLICY "Class members read announcement comments" ON announcement_comments
FOR SELECT USING (is_super_admin() OR can_join_announcement(announcement_id, university_id));

DROP POLICY IF EXISTS "Class members comment on announcements" ON announcement_comments;
CREATE POLICY "Class members comment on announcements" ON announcement_comments
FOR INSERT WITH CHECK (
  author_id = auth.uid()
  AND deleted_at IS NULL
  AND university_id = (SELECT a.university_id FROM announcements a WHERE a.id = announcement_id)
  AND can_join_announcement(announcement_id, university_id)
);

-- Removing is a soft delete: an author withdraws their own, staff moderate.
DROP POLICY IF EXISTS "Authors and staff remove announcement comments" ON announcement_comments;
CREATE POLICY "Authors and staff remove announcement comments" ON announcement_comments
FOR UPDATE
USING (author_id = auth.uid() OR is_staff_in(university_id))
WITH CHECK (author_id = auth.uid() OR is_staff_in(university_id));

-- Private comments ----------------------------------------------------------
DROP POLICY IF EXISTS "Student and lecturers read private comments" ON assignment_private_comments;
CREATE POLICY "Student and lecturers read private comments" ON assignment_private_comments
FOR SELECT USING (
  student_id = auth.uid()
  OR is_course_lecturer(assignment_section(assignment_id))
  OR is_university_admin(university_id)
  OR is_super_admin()
);

DROP POLICY IF EXISTS "Student and lecturers write private comments" ON assignment_private_comments;
CREATE POLICY "Student and lecturers write private comments" ON assignment_private_comments
FOR INSERT WITH CHECK (
  author_id = auth.uid()
  AND deleted_at IS NULL
  AND university_id = (SELECT a.university_id FROM assignments a WHERE a.id = assignment_id)
  AND (
    (student_id = auth.uid() AND is_course_student(assignment_section(assignment_id)))
    OR (
      is_course_lecturer(assignment_section(assignment_id))
      AND EXISTS (
        SELECT 1 FROM course_enrollments e
        WHERE e.course_section_id = assignment_section(assignment_id) AND e.student_id = assignment_private_comments.student_id
      )
    )
  )
);

DROP POLICY IF EXISTS "Authors remove private comments" ON assignment_private_comments;
CREATE POLICY "Authors remove private comments" ON assignment_private_comments
FOR UPDATE USING (author_id = auth.uid()) WITH CHECK (author_id = auth.uid());

GRANT SELECT, INSERT, UPDATE ON public.announcement_comments TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.assignment_private_comments TO authenticated;
GRANT ALL ON public.announcement_comments TO service_role;
GRANT ALL ON public.assignment_private_comments TO service_role;
