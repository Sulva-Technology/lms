import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getTenantContext } from '@/lib/tenant/context';
import { getTenantBrand } from '@/lib/tenant/brand';
import { JoinCodeService, JoinError, type JoinPreview } from '@/lib/services/join-code.service';
import { rateLimit } from '@/lib/rate-limit';

/**
 * What both join pages need: who is signed in, whether they still need to give
 * a name, and (for a link) which class the code opens.
 */
export async function loadJoinPage(code?: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const [tenant, brand] = await Promise.all([getTenantContext(), getTenantBrand()]);

  let askForName = false;
  let firstName = '';
  let lastName = '';
  if (user) {
    const admin = createAdminClient();
    const { data: profile } = await admin.from('profiles').select('id').eq('id', user.id).maybeSingle();
    const meta = user.user_metadata || {};
    const full = String(meta.full_name || meta.name || '').trim().split(/\s+/);
    firstName = meta.given_name || meta.first_name || full[0] || '';
    lastName = meta.family_name || meta.last_name || full.slice(1).join(' ') || '';
    askForName = !profile && (!firstName || !lastName);
  }

  let preview: JoinPreview | null = null;
  let previewError: string | null = null;
  if (code && user) {
    const limit = await rateLimit(`join-preview:${user.id}`, 30, 10 * 60_000);
    if (!limit.success) previewError = 'Too many attempts. Wait a few minutes and try again.';
    else {
      try {
        preview = await new JoinCodeService(createAdminClient()).preview(code, tenant?.universityId ?? null);
      } catch (error) {
        previewError = error instanceof JoinError ? error.message : 'We could not look up that class.';
      }
    }
  }

  return { user, tenant, brand, askForName, firstName, lastName, preview, previewError };
}
