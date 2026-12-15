'use server'

import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { loginSchema, forgotPasswordSchema, resetPasswordSchema } from '@/lib/validation/auth';
import { decideAfterSignIn, safeResumePath } from '@/lib/auth/post-sign-in';
import { getTenantContext } from '@/lib/tenant/context';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { getAuthErrorMessage } from '@/utils/auth-errors';
import { getEmailLinkOrigin } from '@/lib/tenant/origin';

export async function loginAction(formData: FormData) {
  try {
    const parsed = loginSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) {
      return { error: parsed.error.issues[0].message };
    }

    const supabase = await createClient();
    
    const { data, error } = await supabase.auth.signInWithPassword({
      email: parsed.data.email,
      password: parsed.data.password,
    });

    if (error) {
      return { error: getAuthErrorMessage(error) };
    }

    // The admin client reads standing, so first-login navigation does not
    // depend on RLS seeing a session cookie issued in this same action.
    const tenant = await getTenantContext();
    const outcome = await decideAfterSignIn(createAdminClient(), data.user.id, tenant?.universityId ?? null, {
      invited: Boolean(data.user.user_metadata?.role),
      continueTo: formData.get('continueTo')?.toString() ?? null,
    });

    if (outcome.kind === 'reject') {
      await supabase.auth.signOut();
      return { error: outcome.error };
    }

    return { success: true, redirectTo: outcome.to };
  } catch (error) {
    console.error('Unexpected login action error:', error);
    return { error: getAuthErrorMessage(error) };
  }
}

export async function logoutAction() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  revalidatePath('/', 'layout');
  return redirect('/login');
}

export async function forgotPasswordAction(formData: FormData) {
  const parsed = forgotPasswordSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const supabase = await createClient();

  // The reset link has to come back to the school the person is signing in to,
  // not to the platform's own front door.
  const appUrl = await getEmailLinkOrigin();

  const { error } = await supabase.auth.resetPasswordForEmail(parsed.data.email, {
    redirectTo: `${appUrl}/auth/callback?next=/reset-password`,
  });

  if (error) return { error: error.message };
  
  return { success: true, message: 'Password reset instructions sent to your email.' };
}

export async function resetPasswordAction(formData: FormData) {
  const parsed = resetPasswordSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const supabase = await createClient();
  
  const { error } = await supabase.auth.updateUser({
    password: parsed.data.password
  });

  if (error) return { error: error.message };
  
  return { success: true, redirectTo: '/login?message=Password%20updated%20successfully' };
}

const OAUTH_PROVIDERS = ['google', 'azure'] as const;
export type OAuthProvider = (typeof OAUTH_PROVIDERS)[number];

/**
 * Starts Google or Microsoft sign-in. The provider sends the person back to
 * this same host, so a school's sign-in never detours through the platform
 * domain, and /auth/continue then applies the same rules as password login.
 */
export async function oauthSignInAction(provider: string, continueTo?: string | null) {
  if (!OAUTH_PROVIDERS.includes(provider as OAuthProvider)) {
    return { error: 'That sign-in method is not available.' };
  }

  const supabase = await createClient();
  const origin = await getEmailLinkOrigin();
  const resume = safeResumePath(continueTo);
  const next = resume ? `/auth/continue?to=${encodeURIComponent(resume)}` : '/auth/continue';
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: provider as OAuthProvider,
    options: {
      redirectTo: `${origin}/auth/callback?next=${encodeURIComponent(next)}`,
      // Microsoft only returns an email address when asked for it.
      scopes: provider === 'azure' ? 'email openid profile' : undefined,
      queryParams: provider === 'google' ? { prompt: 'select_account' } : undefined,
    },
  });

  if (error || !data?.url) return { error: getAuthErrorMessage(error) };
  return { success: true, url: data.url };
}
