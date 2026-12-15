import { NextResponse, type NextRequest } from 'next/server';
import { getSession } from '@/lib/auth/session';
import { getRoleRedirectPath } from '@/lib/auth/roles';

export const dynamic = 'force-dynamic';

/** Where the installed app opens: your own dashboard, or sign-in. */
export async function GET(request: NextRequest) {
  const session = await getSession();
  const to = session.role ? getRoleRedirectPath(session.role) : '/login';
  return NextResponse.redirect(new URL(to, request.url));
}
