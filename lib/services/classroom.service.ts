import { addMembership, getMembership, type SupabaseLike } from '@/lib/auth/membership';
import { isValidSubdomain, slugifySubdomain } from '@/lib/tenant/host';
import { bootstrapAcademicStructure } from './tenant-bootstrap';

export const FREE_CLASSROOM_PLAN = 'free-classroom';

export class ClassroomError extends Error {}

export interface ClassroomOwner {
  id: string;
  email: string | null;
  firstName: string;
  lastName: string;
  avatarUrl?: string | null;
}

export interface NewClass {
  title: string;
  /** Optional; derived from the title when left out. */
  code?: string | null;
}

/** "Basic Science JSS2" -> "BSJ" and a number; always a valid course code. */
export function deriveCourseCode(title: string, attempt = 0): string {
  const initials = title
    .split(/\s+/)
    .map((word) => word.replace(/[^A-Za-z0-9]/g, '')[0] || '')
    .join('')
    .toUpperCase()
    .slice(0, 4);
  const base = initials || 'CLS';
  return attempt === 0 ? `${base}101` : `${base}${101 + attempt}`;
}

/**
 * A subdomain from a classroom name. A taken or unusable one gets a short
 * numeric suffix rather than an error: a teacher should never have to pick a
 * web address to get started.
 */
export function candidateSubdomains(name: string, random: () => number = Math.random): string[] {
  const base = slugifySubdomain(name).slice(0, 40).replace(/-+$/g, '') || 'classroom';
  const usable = isValidSubdomain(base) ? base : `${base}-class`;
  const suffixed = Array.from({ length: 4 }, () => `${usable}-${1000 + Math.floor(random() * 9000)}`);
  return [usable, ...suffixed];
}

/**
 * Free classrooms: one teacher, their own organisation, open for students by
 * class code. Runs on the service role because the person has no membership
 * anywhere yet, so every guard RLS would supply is applied here instead.
 */
export class ClassroomService {
  constructor(private admin: SupabaseLike, private now: () => Date = () => new Date()) {}

  async findOwnedClassroom(ownerId: string) {
    const { data, error } = await this.admin
      .from('universities')
      .select('id, name, subdomain')
      .eq('owner_id', ownerId)
      .eq('kind', 'classroom')
      .is('deleted_at', null)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data as { id: string; name: string; subdomain: string } | null;
  }

  async createClassroom(input: {
    owner: ClassroomOwner;
    classroomName: string;
    firstClass?: NewClass | null;
  }): Promise<{ id: string; subdomain: string; created: boolean; sectionId: string | null }> {
    const name = input.classroomName.trim();
    if (name.length < 2) throw new ClassroomError('Give your classroom a name.');
    if (!input.owner.firstName.trim() || !input.owner.lastName.trim()) {
      throw new ClassroomError('Tell us your first and last name.');
    }

    const existing = await this.findOwnedClassroom(input.owner.id);
    if (existing) return { id: existing.id, subdomain: existing.subdomain, created: false, sectionId: null };

    const { error: profileError } = await this.admin.from('profiles').upsert(
      {
        id: input.owner.id,
        first_name: input.owner.firstName.trim(),
        last_name: input.owner.lastName.trim(),
        email: input.owner.email,
        avatar_url: input.owner.avatarUrl ?? null,
      },
      { onConflict: 'id' },
    );
    if (profileError) throw new Error(profileError.message);

    const university = await this.insertWithFreeSubdomain(name, input.owner.id);

    try {
      await addMembership(this.admin, { userId: input.owner.id, universityId: university.id, role: 'lecturer' });
      await bootstrapAcademicStructure(this.admin as any, university.id, {
        now: this.now(),
        facultyName: 'Classroom',
        departmentName: 'Classes',
      });
      await this.subscribeToFreePlan(university.id);
      const sectionId = input.firstClass?.title?.trim()
        ? (await this.createClass({ universityId: university.id, ownerId: input.owner.id, ...input.firstClass })).sectionId
        : null;
      return { id: university.id, subdomain: university.subdomain, created: true, sectionId };
    } catch (error) {
      // A classroom its owner cannot enter is worse than none; start clean.
      await this.admin.from('universities').delete().eq('id', university.id);
      throw error;
    }
  }

  /**
   * Adds a class to a classroom its owner runs: the course, one section in the
   * current term, and the owner as its lecturer. The join code follows from the
   * section trigger in migration 046.
   */
  async createClass(input: { universityId: string; ownerId: string; title: string; code?: string | null }) {
    const title = input.title.trim();
    if (title.length < 2) throw new ClassroomError('Give the class a name.');

    const { data: org, error: orgError } = await this.admin
      .from('universities')
      .select('id, kind, owner_id')
      .eq('id', input.universityId)
      .maybeSingle();
    if (orgError) throw new Error(orgError.message);
    if (!org || org.kind !== 'classroom' || org.owner_id !== input.ownerId) {
      throw new ClassroomError('Only the owner of a free classroom can add classes here. Ask your administrator.');
    }
    const membership = await getMembership(this.admin, input.ownerId, input.universityId);
    if (!membership) throw new ClassroomError('Your place in this classroom is missing. Sign in again.');

    const structure = await bootstrapAcademicStructure(this.admin as any, input.universityId, { now: this.now() });
    if (!structure.departmentId || !structure.semesterId) {
      throw new Error('The classroom has no term to put a class in.');
    }

    let course: { id: string } | null = null;
    const requested = input.code?.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) || null;
    for (let attempt = 0; attempt < 8 && !course; attempt += 1) {
      const code = requested && attempt === 0 ? requested : deriveCourseCode(requested || title, attempt);
      const { data, error } = await this.admin
        .from('courses')
        .insert({
          university_id: input.universityId,
          department_id: structure.departmentId,
          title,
          code,
          credits: 1,
          status: 'published',
        })
        .select('id')
        .single();
      if (error && (error as { code?: string }).code === '23505') continue;
      if (error) throw new Error(error.message);
      course = data;
    }
    if (!course) throw new ClassroomError('Could not find a free course code. Try a different class name.');

    const { data: section, error: sectionError } = await this.admin
      .from('course_sections')
      .insert({
        university_id: input.universityId,
        course_id: course.id,
        semester_id: structure.semesterId,
        name: title,
      })
      .select('id')
      .single();
    if (sectionError) throw new Error(sectionError.message);

    const { error: lecturerError } = await this.admin.from('course_lecturers').insert({
      university_id: input.universityId,
      course_section_id: section.id,
      lecturer_id: input.ownerId,
      is_primary: true,
    });
    if (lecturerError) throw new Error(lecturerError.message);

    return { courseId: course.id, sectionId: section.id as string };
  }

  private async insertWithFreeSubdomain(name: string, ownerId: string) {
    for (const subdomain of candidateSubdomains(name)) {
      const { data, error } = await this.admin
        .from('universities')
        .insert({ name, subdomain, status: 'active', mode: 'academic', kind: 'classroom', owner_id: ownerId })
        .select('id, subdomain')
        .single();
      if (!error) return data as { id: string; subdomain: string };
      if ((error as { code?: string }).code !== '23505') throw new Error(error.message);
    }
    throw new ClassroomError('Could not find a free web address for that name. Try another name.');
  }

  private async subscribeToFreePlan(universityId: string) {
    const { data: plan } = await this.admin
      .from('platform_plans')
      .select('id')
      .eq('slug', FREE_CLASSROOM_PLAN)
      .maybeSingle();
    const { error } = await this.admin.from('university_plan_subscriptions').upsert(
      { university_id: universityId, plan_id: plan?.id ?? null, status: 'active' },
      { onConflict: 'university_id' },
    );
    if (error) throw new Error(error.message);
  }
}
