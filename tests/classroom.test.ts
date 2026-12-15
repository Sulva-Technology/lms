import { describe, expect, it } from 'vitest';
import { createSupabaseStub } from './helpers/supabase-stub';
import { candidateSubdomains, ClassroomService, deriveCourseCode } from '@/lib/services/classroom.service';
import { isValidSubdomain } from '@/lib/tenant/host';

const OWNER = { id: 'user-t', email: 't@example.com', firstName: 'Tolu', lastName: 'Adeyemi' };
const now = () => new Date('2026-12-15T00:00:00Z');

const emptyWorld = (extra: Record<string, any[]> = {}) =>
  createSupabaseStub({
    universities: [],
    profiles: [],
    memberships: [],
    departments: [],
    semesters: [],
    faculties: [],
    academic_sessions: [],
    platform_plans: [{ id: 'plan-free', slug: 'free-classroom' }],
    university_plan_subscriptions: [],
    courses: [],
    course_sections: [],
    course_lecturers: [],
    ...extra,
  });

describe('classroom naming', () => {
  it('turns a name into a usable web address, with suffixed fallbacks', () => {
    const [first, ...rest] = candidateSubdomains("Mrs Adeyemi's Science Class", () => 0.5);
    expect(first).toBe('mrs-adeyemi-s-science-class');
    expect(rest).toHaveLength(4);
    for (const candidate of [first, ...rest]) expect(isValidSubdomain(candidate)).toBe(true);
  });

  it('never proposes a reserved address', () => {
    expect(candidateSubdomains('Admin')[0]).toBe('admin-class');
    expect(candidateSubdomains('!!!')[0]).toBe('classroom');
  });

  it('derives course codes from initials and steps the number on collision', () => {
    expect(deriveCourseCode('Basic Science JSS2')).toBe('BSJ101');
    expect(deriveCourseCode('Basic Science JSS2', 2)).toBe('BSJ103');
  });
});

describe('ClassroomService.createClassroom', () => {
  it('creates the organisation, makes the teacher its lecturer, and puts it on the free plan', async () => {
    const stub = emptyWorld();
    const result = await new ClassroomService(stub.client, now).createClassroom({
      owner: OWNER,
      classroomName: 'Science Class',
      firstClass: { title: 'Basic Science' },
    });

    expect(result.created).toBe(true);
    expect(stub.inserted.universities?.[0]).toMatchObject({ kind: 'classroom', owner_id: OWNER.id, subdomain: 'science-class' });
    expect(stub.inserted.memberships?.[0]).toMatchObject({ user_id: OWNER.id, role: 'lecturer' });
    expect(stub.inserted.university_plan_subscriptions?.[0]).toMatchObject({ plan_id: 'plan-free', status: 'active' });
    expect(stub.inserted.courses?.[0]).toMatchObject({ title: 'Basic Science', code: 'BS101', status: 'published' });
    expect(stub.inserted.course_lecturers?.[0]).toMatchObject({ lecturer_id: OWNER.id, is_primary: true });
    expect(result.sectionId).toBeTruthy();
  });

  it('returns the existing classroom instead of creating a second', async () => {
    const stub = emptyWorld({
      universities: [{ id: 'u1', name: 'Mine', subdomain: 'mine', kind: 'classroom', owner_id: OWNER.id, deleted_at: null }],
    });
    const result = await new ClassroomService(stub.client, now).createClassroom({ owner: OWNER, classroomName: 'Another' });
    expect(result).toMatchObject({ id: 'u1', created: false });
    expect(stub.inserted.universities).toBeUndefined();
  });
});

describe('ClassroomService.createClass', () => {
  it('refuses anyone but the owner of a free classroom', async () => {
    const stub = emptyWorld({
      universities: [{ id: 'u1', kind: 'institution', owner_id: null }],
    });
    await expect(
      new ClassroomService(stub.client, now).createClass({ universityId: 'u1', ownerId: OWNER.id, title: 'Maths' }),
    ).rejects.toThrow('Only the owner');
  });
});
