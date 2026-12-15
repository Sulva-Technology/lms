import { ProfileSetupForm } from "@/components/auth/ProfileSetupForm"
import { getRoleRedirectPath } from "@/lib/auth/redirects"
import { normalizeRoleParam } from "@/lib/auth/roles"
import { accountHasPassword } from "@/lib/auth/password-status"
import { createAdminClient } from "@/lib/supabase/admin"
import { createClient } from "@/lib/supabase/server"
import { redirect } from "next/navigation"

export default async function ProfilePage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    redirect("/login")
  }

  const adminClient = createAdminClient()

  // Standing lives on memberships since migration 045; a person who already
  // holds one has nothing left to set up.
  const [{ data: profile }, { data: membership }] = await Promise.all([
    adminClient.from("profiles").select("id").eq("id", user.id).maybeSingle(),
    adminClient
      .from("memberships")
      .select("role")
      .eq("user_id", user.id)
      .is("deleted_at", null)
      .limit(1)
      .maybeSingle(),
  ])

  if (profile && membership?.role) {
    redirect(getRoleRedirectPath(membership.role as any))
  }

  const assignedRole = normalizeRoleParam(user.user_metadata?.role)
  const universityId = user.user_metadata?.university_id as string | undefined
  let universityName: string | null = null

  if (universityId) {
    const { data: university } = await adminClient
      .from("universities")
      .select("name")
      .eq("id", universityId)
      .maybeSingle()

    universityName = university?.name ?? null
  }

  const inviteError = !assignedRole
    ? "This invite is missing secure role metadata. Ask an administrator to resend it."
    : assignedRole !== "super_admin" && !universityId
      ? "This invite is missing a university assignment. Ask an administrator to resend it."
      : null

  // Someone who set a password through the recovery link is only missing a
  // profile, so onboarding must not ask them for a password they already have.
  const hasPassword = await accountHasPassword(supabase)

  return (
    <ProfileSetupForm
      assignedRole={assignedRole}
      universityName={universityName}
      email={user.email}
      initialFirstName={user.user_metadata?.first_name}
      initialLastName={user.user_metadata?.last_name}
      inviteError={inviteError}
      requiresPassword={!hasPassword}
    />
  )
}
