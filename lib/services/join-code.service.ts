import { addMembership, getMembership, type SupabaseLike } from '@/lib/auth/membership';

/** Unambiguous alphabet: no 0/O, 1/I/L. Matches the CHECK in migration 046. */
export const JOIN_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const JOIN_CODE_LENGTH = 7;
const JOIN_CODE_PATTERN = /^[A-HJKMNP-Z2-9]{7}$/;

/** Accepts what people actually type: lower case, spaces, dashes. */
export function normalizeJoinCode(input: string | null | undefined): string | null {
  const code = (input || '').toUpperCase().replace(/[\s-]/g, '');
  return JOIN_CODE_PATTERN.test(code) ? code : null;
}

export function generateJoinCode(random: () => number = Math.random): string {
  let code = '';
  for (let i = 0; i < JOIN_CODE_LENGTH; i += 1) {
    code += JOIN_CODE_ALPHABET[Math.floor(random() * JOIN_CODE_ALPHABET.length)];
  }
  return code;
}

export class JoinError extends Error {}

export interface JoinPreview {
  sectionId: string;
  universityId: string;
  courseId: string;
  courseCode: string;
  courseTitle: string;
  sectionName: string;
  teacherName: string | null;
}

export interface JoinInput {
  code: string;
  tenantId: string | null;
  user: { id: string; email: string | null; metadata?: Record<string, any> };
  firstName?: string | null;
  lastName?: string | null;
}

const one = <T>(value: T | T[] | null | undefined): T | null =>
  Array.isArray(value) ? value[0] ?? null : value ?? null;

/**
 * Letting a student into a class by code.
 *
 * Runs on the service role because the student cannot read join codes (see
 * migration 046) and has no membership yet to satisfy RLS with. Every rule a
 * policy would have enforced is therefore enforced here, in order:
 * the code is live, it belongs to the school whose host this is, the person is
 * not already staff there, and the class has room.
 */
export class JoinCodeService {
  constructor(private admin: SupabaseLike) {}

  async preview(rawCode: string, tenantId: string | null): Promise<JoinPreview> {
    const code = normalizeJoinCode(rawCode);
    if (!code) throw new JoinError('That code does not look right. Class codes are 7 letters and numbers.');

    const { data: row, error } = await this.admin
      .from('section_join_codes')
      .select('course_section_id, university_id, enabled')
      .eq('code', code)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!row || !row.enabled) throw new JoinError('No class uses that code. Check it with your teacher.');
    if (!tenantId || row.university_id !== tenantId) {
      throw new JoinError('That code belongs to another school. Open the link your teacher shared.');
    }

    const { data: section, error: sectionError } = await this.admin
      .from('course_sections')
      .select('id, name, university_id, course_id, courses(id, code, title), course_lecturers(is_primary, profiles(first_name, last_name))')
      .eq('id', row.course_section_id)
      .maybeSingle();
    if (sectionError) throw new Error(sectionError.message);
    if (!section) throw new JoinError('That class is no longer available.');

    const course: any = one(section.courses);
    const lecturers: any[] = Array.isArray(section.course_lecturers) ? section.course_lecturers : [];
    const lead = lecturers.find((l) => l.is_primary) || lecturers[0];
    const teacher: any = one(lead?.profiles);

    return {
      sectionId: section.id,
      universityId: section.university_id,
      courseId: course?.id || section.course_id,
      courseCode: course?.code || 'Class',
      courseTitle: course?.title || section.name,
      sectionName: section.name,
      teacherName: teacher ? [teacher.first_name, teacher.last_name].filter(Boolean).join(' ') || null : null,
    };
  }

  async join(input: JoinInput): Promise<JoinPreview & { alreadyEnrolled: boolean }> {
    const preview = await this.preview(input.code, input.tenantId);
    const userId = input.user.id;

    const membership = await getMembership(this.admin, userId, preview.universityId);
    if (membership && membership.role !== 'student') {
      throw new JoinError('You are staff at this school, so you cannot join a class as a student.');
    }

    if (!membership) {
      await this.requireSeatAtOrganisation(preview.universityId);
      await this.ensureProfile(input);
      await addMembership(this.admin, { userId, universityId: preview.universityId, role: 'student' });
    }

    const { data: existing, error: existingError } = await this.admin
      .from('course_enrollments')
      .select('id, status')
      .eq('course_section_id', preview.sectionId)
      .eq('student_id', userId)
      .maybeSingle();
    if (existingError) throw new Error(existingError.message);
    if (existing?.status === 'active') return { ...preview, alreadyEnrolled: true };

    await this.requireRoom(preview.sectionId);

    const { error: enrollError } = await this.admin.from('course_enrollments').upsert(
      {
        university_id: preview.universityId,
        course_section_id: preview.sectionId,
        student_id: userId,
        status: 'active',
      },
      { onConflict: 'course_section_id,student_id' },
    );
    if (enrollError) throw new Error(enrollError.message);

    return { ...preview, alreadyEnrolled: false };
  }

  /**
   * A plan's student limit (150 on a free classroom) counts people, not
   * enrolments, so it is checked only when someone new arrives.
   */
  private async requireSeatAtOrganisation(universityId: string) {
    const { data: subscription } = await this.admin
      .from('university_plan_subscriptions')
      .select('platform_plans(max_students)')
      .eq('university_id', universityId)
      .maybeSingle();
    const max = one<any>(subscription?.platform_plans)?.max_students;
    if (!max) return;

    const { count, error } = await this.admin
      .from('memberships')
      .select('user_id', { count: 'exact', head: true })
      .eq('university_id', universityId)
      .eq('role', 'student')
      .is('deleted_at', null);
    if (error) throw new Error(error.message);
    if ((count || 0) >= max) {
      throw new JoinError(`This classroom has reached its ${max}-student limit. Ask your teacher to upgrade the plan.`);
    }
  }

  private async requireRoom(sectionId: string) {
    const { data: section } = await this.admin
      .from('course_sections')
      .select('capacity')
      .eq('id', sectionId)
      .maybeSingle();
    if (!section?.capacity) return;

    const { count, error } = await this.admin
      .from('course_enrollments')
      .select('id', { count: 'exact', head: true })
      .eq('course_section_id', sectionId)
      .eq('status', 'active');
    if (error) throw new Error(error.message);
    if ((count || 0) >= section.capacity) {
      throw new JoinError('This class is full. Ask your teacher to raise its capacity.');
    }
  }

  /**
   * A first Google or Microsoft sign-in has an account but no profile. The
   * provider usually supplies a name; the form asks only when it did not.
   */
  private async ensureProfile(input: JoinInput) {
    const { data: profile } = await this.admin
      .from('profiles')
      .select('id')
      .eq('id', input.user.id)
      .maybeSingle();
    if (profile) return;

    const meta = input.user.metadata || {};
    const fullName: string = meta.full_name || meta.name || '';
    const [metaFirst, ...metaRest] = fullName.trim().split(/\s+/);
    const firstName = (input.firstName || meta.given_name || meta.first_name || metaFirst || '').trim();
    const lastName = (input.lastName || meta.family_name || meta.last_name || metaRest.join(' ') || '').trim();
    if (!firstName || !lastName) throw new JoinError('Tell us your first and last name to join.');

    const { error } = await this.admin.from('profiles').upsert(
      {
        id: input.user.id,
        first_name: firstName,
        last_name: lastName,
        email: input.user.email,
        avatar_url: meta.avatar_url || meta.picture || null,
      },
      { onConflict: 'id' },
    );
    if (error) throw new Error(error.message);
  }
}
