import { AuthLayout } from "@/components/auth/AuthLayout"
import { LoginForm } from "@/components/auth/LoginForm"
import { enabledOAuthProviders } from "@/lib/auth/oauth-providers"
import { getTenantBrand } from "@/lib/tenant/brand"
import { safeResumePath } from "@/lib/auth/post-sign-in"

const KNOWN_ERRORS: Record<string, string> = {
  "wrong-school": "This account is not a member of this school.",
  auth_callback_failed: "That sign-in link has expired or was already used. Please sign in again.",
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; redirectTo?: string }>
}) {
  const brand = await getTenantBrand()
  const { error, redirectTo } = await searchParams
  const continueTo = safeResumePath(redirectTo) ?? undefined
  // Only short, plain messages are echoed back; anything else reads generically.
  const initialError = error
    ? KNOWN_ERRORS[error] ?? (error.length <= 120 && /^[\w .,'-]+$/.test(error) ? error : "Sign-in did not complete. Please try again.")
    : ""

  return (
    <AuthLayout
      brand={brand ?? undefined}
      title="Welcome back"
      subtitle={
        brand
          ? `Sign in with the account ${brand.name} issued you.`
          : "Sign in to reach your courses, classes and results."
      }
    >
      <LoginForm providers={enabledOAuthProviders()} initialError={initialError} continueTo={continueTo} />
    </AuthLayout>
  )
}
