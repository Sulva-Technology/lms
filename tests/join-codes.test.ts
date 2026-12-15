import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createSupabaseStub } from './helpers/supabase-stub';
import {
  generateJoinCode,
  JoinCodeService,
  JoinError,
  normalizeJoinCode,
} from '@/lib/services/join-code.service';
import { safeResumePath } from '@/lib/auth/post-sign-in';

const SCHOOL = 'uni-school';
const OTHER = 'uni-other';
const SECTION = 'section-1';
const ADA = 'user-ada';

const world = (overrides: Record<string, any[]> = {}) =>
  createSupabaseStub({
    section_join_codes: [{ course_section_id: SECTION, university_id: SCHOOL, code: 'ABC2DEF', enabled: true }],
    course_sections: [
      {
        id: SECTION,
        name: 'Group A',
        university_id: SCHOOL,
        course_id: 'course-1',
        capacity: null,
        courses: { id: 'course-1', code: 'CSC101', title: 'Intro to Computing' },
        course_lecturers: [{ is_primary: true, profiles: { first_name: 'John', last_name: 'Okafor' } }],
      },
    ],
    profiles: [],
    memberships: [],
    course_enrollments: [],
    ...overrides,
  });

const ada = { id: ADA, email: 'ada@example.com', metadata: { full_name: 'Ada Obi' } };

describe('join code format', () => {
  it('accepts what people type: lower case, spaces and dashes', () => {
    expect(normalizeJoinCode(' abc-2def ')).toBe('ABC2DEF');
  });

  it('rejects ambiguous characters and wrong lengths', () => {
    expect(normalizeJoinCode('ABC0DEF')).toBeNull();
    expect(normalizeJoinCode('ABCI2EF')).toBeNull();
    expect(normalizeJoinCode('ABC2DE')).toBeNull();
  });

  it('generates codes the database CHECK accepts', () => {
    for (let i = 0; i < 200; i += 1) expect(normalizeJoinCode(generateJoinCode())).not.toBeNull();
  });

  it('migration 046 enforces the same alphabet the service uses', () => {
    const sql = readFileSync('supabase/migrations/046_section_join_codes.sql', 'utf8');
    expect(sql).toContain("'ABCDEFGHJKMNPQRSTUVWXYZ23456789'");
    expect(sql).toContain("'^[A-HJKMNP-Z2-9]{7}$'");
  });
});

describe('JoinCodeService.join', () => {
  it('gives a first-time Google account a profile, a student membership and a seat', async () => {
    const stub = world();
    const result = await new JoinCodeService(stub.client).join({ code: 'abc-2def', tenantId: SCHOOL, user: ada });

    expect(result).toMatchObject({ courseCode: 'CSC101', teacherName: 'John Okafor', alreadyEnrolled: false });
    expect(stub.inserted.profiles?.[0]).toMatchObject({ id: ADA, first_name: 'Ada', last_name: 'Obi' });
    expect(stub.inserted.memberships?.[0]).toMatchObject({ user_id: ADA, university_id: SCHOOL, role: 'student' });
    expect(stub.inserted.course_enrollments?.[0]).toMatchObject({ student_id: ADA, course_section_id: SECTION, status: 'active' });
  });

  it('asks for a name when the provider gave none', async () => {
    const stub = world();
    await expect(
      new JoinCodeService(stub.client).join({ code: 'ABC2DEF', tenantId: SCHOOL, user: { id: ADA, email: null } }),
    ).rejects.toThrow('first and last name');
  });

  it('refuses a code on another school’s host', async () => {
    const stub = world();
    await expect(
      new JoinCodeService(stub.client).join({ code: 'ABC2DEF', tenantId: OTHER, user: ada }),
    ).rejects.toBeInstanceOf(JoinError);
    expect(stub.inserted.course_enrollments).toBeUndefined();
  });

  it('refuses a switched-off code', async () => {
    const stub = world({
      section_join_codes: [{ course_section_id: SECTION, university_id: SCHOOL, code: 'ABC2DEF', enabled: false }],
    });
    await expect(new JoinCodeService(stub.client).join({ code: 'ABC2DEF', tenantId: SCHOOL, user: ada })).rejects.toThrow(
      'No class uses that code',
    );
  });

  it('will not turn a lecturer into a student', async () => {
    const stub = world({
      memberships: [{ user_id: ADA, university_id: SCHOOL, role: 'lecturer', deleted_at: null }],
    });
    await expect(new JoinCodeService(stub.client).join({ code: 'ABC2DEF', tenantId: SCHOOL, user: ada })).rejects.toThrow(
      'staff',
    );
  });

  it('reports an existing seat instead of adding another', async () => {
    const stub = world({
      profiles: [{ id: ADA }],
      memberships: [{ user_id: ADA, university_id: SCHOOL, role: 'student', deleted_at: null }],
      course_enrollments: [{ id: 'e1', course_section_id: SECTION, student_id: ADA, status: 'active' }],
    });
    const result = await new JoinCodeService(stub.client).join({ code: 'ABC2DEF', tenantId: SCHOOL, user: ada });
    expect(result.alreadyEnrolled).toBe(true);
    expect(stub.inserted.course_enrollments).toBeUndefined();
  });

  it('stops a new student when the plan is full', async () => {
    const stub = world({
      university_plan_subscriptions: [{ university_id: SCHOOL, platform_plans: { max_students: 1 } }],
      memberships: [{ user_id: 'someone', university_id: SCHOOL, role: 'student', deleted_at: null }],
    });
    await expect(new JoinCodeService(stub.client).join({ code: 'ABC2DEF', tenantId: SCHOOL, user: ada })).rejects.toThrow(
      '1-student limit',
    );
  });

  it('stops at capacity', async () => {
    const stub = world({
      course_sections: [
        { id: SECTION, name: 'Group A', university_id: SCHOOL, course_id: 'c', capacity: 1, courses: { id: 'c', code: 'X', title: 'X' }, course_lecturers: [] },
      ],
      course_enrollments: [{ id: 'e0', course_section_id: SECTION, student_id: 'someone', status: 'active' }],
    });
    await expect(new JoinCodeService(stub.client).join({ code: 'ABC2DEF', tenantId: SCHOOL, user: ada })).rejects.toThrow(
      'full',
    );
  });
});

describe('safeResumePath', () => {
  it('resumes only join pages', () => {
    expect(safeResumePath('/join')).toBe('/join');
    expect(safeResumePath('/join/ABC-2DEF')).toBe('/join/ABC-2DEF');
    expect(safeResumePath('/admin')).toBeNull();
    expect(safeResumePath('//evil.example/join')).toBeNull();
    expect(safeResumePath('/join/../admin')).toBeNull();
  });
});
