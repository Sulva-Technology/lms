export type OAuthProviderId = 'google' | 'azure';

export interface OAuthProviderOption {
  id: OAuthProviderId;
  label: string;
}

const LABELS: Record<OAuthProviderId, string> = {
  google: 'Continue with Google',
  azure: 'Continue with Microsoft',
};

/**
 * The sign-in providers this deployment has switched on in Supabase.
 *
 * Supabase rejects a provider that is not enabled in the dashboard, so a button
 * for one would only ever fail. NEXT_PUBLIC_OAUTH_PROVIDERS names the enabled
 * ones ("google,azure"); unknown names are ignored.
 */
export function enabledOAuthProviders(raw = process.env.NEXT_PUBLIC_OAUTH_PROVIDERS): OAuthProviderOption[] {
  const seen = new Set<OAuthProviderId>();
  for (const part of (raw || '').split(',')) {
    const id = part.trim().toLowerCase();
    const normalized = id === 'microsoft' ? 'azure' : id;
    if (normalized === 'google' || normalized === 'azure') seen.add(normalized);
  }
  return [...seen].map((id) => ({ id, label: LABELS[id] }));
}
