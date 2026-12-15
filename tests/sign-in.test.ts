import { describe, expect, it } from 'vitest';
import { createSupabaseStub } from './helpers/supabase-stub';
import { decideAfterSignIn } from '@/lib/auth/post-sign-in';
import { enabledOAuthProviders } from '@/lib/auth/oauth-providers';
import { matricNumbers } from '@/lib/auth/matric';

const ADA = 'user-ada';
const SCHOOL = 'uni-school';
const OTHER = 'uni-other';

const member = (universityId: string, role = 'student', extra: Record<string, any> = {}) => ({
  user_id: ADA,
  university_id: universityId,
  role,
  student_id: null,
  department_id: null,
  deleted_at: null,
  ...extra,
});

const stub = (opts: { profile?: boolean; memberships?: any[]; platformAdmin?: boolean }) =>
  createSupabaseStub({
    profiles: opts.profile === false ? [] : [{ id: ADA }],
    memberships: opts.memberships || [],
    platform_admins: opts.platformAdmin ? [{ user_id: ADA }] : [],
  }).client;

describe('decideAfterSignIn on a school host', () => {
  it('sends a member to the home of the role they hold at this school', async () => {
    const client = stub({ memberships: [member(SCHOOL, 'lecturer')] });
    expect(await decideAfterSignIn(client, ADA, SCHOOL)).toEqual({ kind: 'redirect', to: '/lecturer' });
  });

  it('refuses a member of a different school', async () => {
    const client = stub({ memberships: [member(OTHER, 'admin')] });
    expect(await decideAfterSignIn(client, ADA, SCHOOL)).toEqual({
      kind: 'reject',
      error: 'This account is not a member of this school.',
    });
  });

  it('treats a deactivated membership as none', async () => {
    const client = stub({ memberships: [member(SCHOOL, 'student', { deleted_at: '2026-01-01' })] });
    expect((await decideAfterSignIn(client, ADA, SCHOOL)).kind).toBe('reject');
  });

  it('finishes an invite in onboarding', async () => {
    const client = stub({ profile: false });
    expect(await decideAfterSignIn(client, ADA, SCHOOL, { invited: true })).toEqual({
      kind: 'redirect',
      to: '/onboarding/profile',
    });
  });

  it('sends a brand-new uninvited account, such as a first Google sign-in, to join a class', async () => {
    const client = stub({ profile: false });
    expect(await decideAfterSignIn(client, ADA, SCHOOL)).toEqual({ kind: 'redirect', to: '/join' });
  });
});

describe('decideAfterSignIn resuming a class link', () => {
  it('returns a non-member to the join link they opened', async () => {
    const client = stub({ memberships: [member(OTHER)] });
    expect(await decideAfterSignIn(client, ADA, SCHOOL, { continueTo: '/join/ABC2DEF' })).toEqual({
      kind: 'redirect',
      to: '/join/ABC2DEF',
    });
  });

  it('ignores anything that is not a join page', async () => {
    const client = stub({ memberships: [member(SCHOOL, 'student')] });
    expect(await decideAfterSignIn(client, ADA, SCHOOL, { continueTo: '/admin' })).toEqual({
      kind: 'redirect',
      to: '/student',
    });
  });
});

describe('decideAfterSignIn on the platform host', () => {
  it('admits the platform operator', async () => {
    const client = stub({ platformAdmin: true });
    expect(await decideAfterSignIn(client, ADA, null)).toEqual({ kind: 'redirect', to: '/superadmin' });
  });

  it('sends a brand-new account to start a free classroom', async () => {
    const client = stub({ profile: false });
    expect(await decideAfterSignIn(client, ADA, null)).toEqual({ kind: 'redirect', to: '/start/classroom' });
  });

  it('points a school member back to their school address', async () => {
    const client = stub({ memberships: [member(SCHOOL)] });
    const outcome = await decideAfterSignIn(client, ADA, null);
    expect(outcome.kind).toBe('reject');
  });
});

describe('enabledOAuthProviders', () => {
  it('lists only providers it knows, once each, and accepts "microsoft" for azure', () => {
    expect(enabledOAuthProviders('google, Microsoft,azure,github').map((p) => p.id)).toEqual(['google', 'azure']);
  });

  it('shows no buttons when nothing is enabled', () => {
    expect(enabledOAuthProviders('')).toEqual([]);
    expect(enabledOAuthProviders(undefined)).toEqual([]);
  });
});

describe('matricNumbers', () => {
  it('reads matric numbers from the membership at the given school only', async () => {
    const client = createSupabaseStub({
      memberships: [
        { user_id: 'a', university_id: SCHOOL, student_id: 'CSC/001' },
        { user_id: 'a', university_id: OTHER, student_id: 'X-9' },
        { user_id: 'b', university_id: SCHOOL, student_id: null },
      ],
    }).client;
    const result = await matricNumbers(client, SCHOOL, ['a', 'b', 'a']);
    expect([...result.entries()]).toEqual([['a', 'CSC/001']]);
  });
});
