'use server'

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { requireRole } from '@/lib/auth/guards';
import { rateLimit } from '@/lib/rate-limit';
import { env } from '@/lib/env';
import { tenantOrigin } from '@/lib/tenant/url';
import { strongPassword } from '@/lib/validation/auth';
import { getAuthErrorMessage } from '@/utils/auth-errors';
import { ClassroomError, ClassroomService } from '@/lib/services/classroom.service';

const name = z.string().trim().min(1).max(80);

const startSchema = z.object({
  classroomName: z.string().trim().min(2, 'Give your classroom a name.').max(80),
  firstName: name,
  lastName: name,
  className: z.string().trim().max(80).optional(),
});

/**
 * One teacher, their own classroom. Afterwards the teacher is signed straight
 * in on the classroom's own address: cookies do not cross subdomains, so the
 * session is handed over with a one-time sign-in token that /auth/callback
 * redeems, instead of asking them to sign in a second time.
 */
export async function startClassroomAction(formData: FormData) {
  const parsed = startSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: 'Sign in first, then start your classroom.' };

  const limit = await rateLimit(`start-classroom:${user.id}`, 5, 60 * 60_000);
  if (!limit.success) return { error: 'Too many attempts. Try again in an hour.' };

  const admin = createAdminClient();
  try {
    const classroom = await new ClassroomService(admin).createClassroom({
      owner: {
        id: user.id,
        email: user.email ?? null,
        firstName: parsed.data.firstName,
        lastName: parsed.data.lastName,
        avatarUrl: user.user_metadata?.avatar_url || user.user_metadata?.picture || null,
      },
      classroomName: parsed.data.classroomName,
      firstClass: parsed.data.className ? { title: parsed.data.className } : null,
    });

    const origin = tenantOrigin(classroom.subdomain, env.NEXT_PUBLIC_ROOT_DOMAIN);
    const landing = classroom.sectionId ? `/lecturer/courses/${classroom.sectionId}` : '/lecturer/courses';
    return { success: true, url: await handoffUrl(admin, user.email, origin, landing), created: classroom.created };
  } catch (error) {
    if (error instanceof ClassroomError) return { error: error.message };
    console.error('Start classroom failed:', error);
    return { error: 'We could not create your classroom. Please try again.' };
  }
}

async function handoffUrl(admin: ReturnType<typeof createAdminClient>, email: string | undefined, origin: string, next: string) {
  const fallback = `${origin}/login`;
  if (!email) return fallback;
  const { data, error } = await admin.auth.admin.generateLink({ type: 'magiclink', email });
  const tokenHash = data?.properties?.hashed_token;
  if (error || !tokenHash) return fallback;
  const params = new URLSearchParams({ token_hash: tokenHash, type: 'magiclink', next });
  return `${origin}/auth/callback?${params.toString()}`;
}

const signUpSchema = z.object({
  email: z.string().trim().email('Enter a valid email address.'),
  password: strongPassword,
  firstName: name,
  lastName: name,
});

/** Email sign-up for a teacher without Google or Microsoft. */
export async function signUpTeacherAction(formData: FormData) {
  const parsed = signUpSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const limit = await rateLimit(`teacher-signup:${parsed.data.email.toLowerCase()}`, 5, 60 * 60_000);
  if (!limit.success) return { error: 'Too many attempts. Try again in an hour.' };

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      emailRedirectTo: `${env.NEXT_PUBLIC_APP_URL}/auth/callback?next=/start/classroom`,
      data: { first_name: parsed.data.firstName, last_name: parsed.data.lastName },
    },
  });
  if (error) return { error: getAuthErrorMessage(error) };

  // With email confirmation off the session exists already; otherwise the
  // confirmation link brings them back to this same page.
  if (data.session) return { success: true, signedIn: true };
  return { success: true, signedIn: false, message: `Check ${parsed.data.email} for a link to confirm your address.` };
}

const classSchema = z.object({
  title: z.string().trim().min(2, 'Give the class a name.').max(80),
  code: z.string().trim().max(12).optional(),
});

/** The owner of a free classroom adds a class in one step. */
export async function createClassAction(formData: FormData) {
  const parsed = classSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const session = await requireRole('lecturer');
  if (!session.universityId) return { error: 'Open your classroom first.' };

  try {
    const result = await new ClassroomService(createAdminClient()).createClass({
      universityId: session.universityId,
      ownerId: session.user.id,
      title: parsed.data.title,
      code: parsed.data.code || null,
    });
    revalidatePath('/lecturer', 'layout');
    return { success: true, redirectTo: `/lecturer/courses/${result.sectionId}` };
  } catch (error) {
    if (error instanceof ClassroomError) return { error: error.message };
    console.error('Create class failed:', error);
    return { error: 'We could not create that class. Please try again.' };
  }
}
