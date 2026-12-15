import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { decideAfterSignIn } from '@/lib/auth/post-sign-in';
import { getTenantContext } from '@/lib/tenant/context';

/**
 * Second half of OAuth sign-in. /auth/callback has exchanged the code for a
 * session; this decides where the account belongs, using the same rules as
 * password login, and signs it back out if it does not belong on this host.
 */
export async function GET(request: NextRequest) {
  const origin = new URL(request.url).origin;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.redirect(new URL('/login?error=auth_callback_failed', origin));
  }

  const tenant = await getTenantContext();
  const outcome = await decideAfterSignIn(createAdminClient(), user.id, tenant?.universityId ?? null, {
    invited: Boolean(user.user_metadata?.role),
    continueTo: new URL(request.url).searchParams.get('to'),
  });

  if (outcome.kind === 'reject') {
    await supabase.auth.signOut();
    const url = new URL('/login', origin);
    url.searchParams.set('error', outcome.error);
    return NextResponse.redirect(url);
  }

  return NextResponse.redirect(new URL(outcome.to, origin));
}
