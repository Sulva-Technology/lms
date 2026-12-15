import { getRoleRedirectPath } from './roles';
import { getMembership, isPlatformAdmin, type SupabaseLike } from './membership';

export type SignInOutcome =
  | { kind: 'redirect'; to: string }
  | { kind: 'reject'; error: string };

/**
 * Where an account goes the moment it has authenticated, whichever way it did.
 *
 * Password login and OAuth both land here so the rules cannot drift apart:
 *
 * - On a school host, a member goes to their role's home there. An account with
 *   no profile yet either finishes its invite or joins a class by code. Anyone
 *   else is refused: being a member of one school grants nothing at another.
 * - On the platform host, only the platform operator signs in. A brand-new
 *   account (no profile, no memberships) is a teacher arriving to start a free
 *   classroom, so it goes to classroom setup rather than being turned away.
 *
 * The role is read from memberships, never from profiles: migration 045
 * removed profiles.role and profiles.university_id.
 */
export async function decideAfterSignIn(
  client: SupabaseLike,
  userId: string,
  tenantId: string | null,
  options: { invited?: boolean; continueTo?: string | null } = {},
): Promise<SignInOutcome> {
  const [{ data: profile }, platformAdmin, membership] = await Promise.all([
    client.from('profiles').select('id').eq('id', userId).maybeSingle(),
    isPlatformAdmin(client, userId),
    tenantId ? getMembership(client, userId, tenantId) : Promise.resolve(null),
  ]);

  // Someone who opened a class link before signing in goes back to it. Joining
  // is how they gain standing here, so not having any yet is no reason to stop.
  const joinPath = safeJoinPath(options.continueTo);

  if (tenantId) {
    if (joinPath) return { kind: 'redirect', to: joinPath };
    if (membership) return { kind: 'redirect', to: getRoleRedirectPath(membership.role) };
    if (platformAdmin) return { kind: 'redirect', to: getRoleRedirectPath('super_admin') };
    // An invite carries its role in metadata and finishes in onboarding. Anyone
    // else new here (typically arriving through Google or Microsoft) joins a
    // class with a code, which is what creates their membership.
    if (!profile) return { kind: 'redirect', to: options.invited ? '/onboarding/profile' : '/join' };
    return { kind: 'reject', error: 'This account is not a member of this school.' };
  }

  if (platformAdmin) return { kind: 'redirect', to: getRoleRedirectPath('super_admin') };

  const { data: anyMembership } = await client
    .from('memberships')
    .select('university_id')
    .eq('user_id', userId)
    .is('deleted_at', null)
    .limit(1)
    .maybeSingle();

  if (!profile && !anyMembership) return { kind: 'redirect', to: '/start/classroom' };

  return { kind: 'reject', error: 'Sign in from your school web address instead of the platform site.' };
}

/** Only a join page may be resumed after sign-in; anything else is ignored. */
export function safeJoinPath(value: string | null | undefined): string | null {
  if (!value) return null;
  return /^\/join(\/[A-Za-z0-9-]{1,20})?$/.test(value) ? value : null;
}
