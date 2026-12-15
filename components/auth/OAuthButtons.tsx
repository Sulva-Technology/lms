"use client"

import * as React from "react"
import { motion } from "motion/react"
import { Loader2 } from "lucide-react"
import { oauthSignInAction } from "@/app/actions/auth"
import type { OAuthProviderOption } from "@/lib/auth/oauth-providers"

function ProviderMark({ id }: { id: OAuthProviderOption["id"] }) {
  if (id === "google") {
    return (
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden>
        <path fill="#EA4335" d="M12 10.2v3.9h5.4c-.2 1.3-1.6 3.9-5.4 3.9-3.3 0-5.9-2.7-5.9-6s2.6-6 5.9-6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.8 3.4 14.6 2.4 12 2.4 6.7 2.4 2.4 6.7 2.4 12s4.3 9.6 9.6 9.6c5.5 0 9.2-3.9 9.2-9.4 0-.6-.1-1.1-.2-1.6H12z" />
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden>
      <path fill="#F25022" d="M2 2h9.5v9.5H2z" />
      <path fill="#7FBA00" d="M12.5 2H22v9.5h-9.5z" />
      <path fill="#00A4EF" d="M2 12.5h9.5V22H2z" />
      <path fill="#FFB900" d="M12.5 12.5H22V22h-9.5z" />
    </svg>
  )
}

/**
 * Google and Microsoft sign-in. Rendered only for providers the deployment
 * has enabled, so a button never leads to a provider error.
 */
export function OAuthButtons({
  providers,
  onError,
  continueTo,
}: {
  providers: OAuthProviderOption[]
  onError: (message: string) => void
  continueTo?: string
}) {
  const [pending, setPending] = React.useState<string | null>(null)

  if (providers.length === 0) return null

  const start = async (id: string) => {
    setPending(id)
    const result = await oauthSignInAction(id, continueTo)
    if (result?.url) {
      window.location.assign(result.url)
      return
    }
    onError(result?.error || "That sign-in method is not available right now.")
    setPending(null)
  }

  return (
    <div className="space-y-3">
      {providers.map((provider, index) => (
        <motion.button
          key={provider.id}
          type="button"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: index * 0.05, duration: 0.25 }}
          whileHover={{ y: -1 }}
          whileTap={{ scale: 0.98 }}
          disabled={pending !== null}
          onClick={() => start(provider.id)}
          className="flex min-h-12 w-full items-center justify-center gap-3 rounded-control border border-line bg-surface px-4 text-sm font-semibold text-ink shadow-sm transition-colors hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {pending === provider.id ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <ProviderMark id={provider.id} />}
          {provider.label}
        </motion.button>
      ))}
      <div className="flex items-center gap-3 text-xs font-medium uppercase tracking-wide text-ink-subtle" aria-hidden>
        <span className="h-px flex-1 bg-line" />
        or with email
        <span className="h-px flex-1 bg-line" />
      </div>
    </div>
  )
}
