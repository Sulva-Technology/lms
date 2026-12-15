import { AuthLayout } from "@/components/auth/AuthLayout"
import { StartClassroomFlow } from "@/components/classroom/StartClassroomFlow"
import { enabledOAuthProviders } from "@/lib/auth/oauth-providers"
import { ClassroomService } from "@/lib/services/classroom.service"
import { createAdminClient } from "@/lib/supabase/admin"
import { createClient } from "@/lib/supabase/server"
import { env } from "@/lib/env"
import { tenantOrigin } from "@/lib/tenant/url"

export const metadata = { title: "Start a free classroom" }

const perks = [
  "Unlimited classes, each with its own join code",
  "Assignments, quizzes, grading and a gradebook",
  "Announcements, discussions and live classes",
  "Free for up to 150 students",
]

export default async function StartClassroomPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  let existing: { name: string; url: string } | null = null
  let firstName = ""
  let lastName = ""
  if (user) {
    const owned = await new ClassroomService(createAdminClient()).findOwnedClassroom(user.id).catch(() => null)
    if (owned) existing = { name: owned.name, url: `${tenantOrigin(owned.subdomain, env.NEXT_PUBLIC_ROOT_DOMAIN)}/login` }
    const meta = user.user_metadata || {}
    const full = String(meta.full_name || meta.name || "").trim().split(/\s+/)
    firstName = meta.given_name || meta.first_name || full[0] || ""
    lastName = meta.family_name || meta.last_name || full.slice(1).join(" ") || ""
  }

  return (
    <AuthLayout
      title={user ? "Name your classroom" : "Start a free classroom"}
      subtitle={
        user
          ? "Two fields and you are teaching. Students join with a code."
          : "For a teacher on their own. No school sign-off, no card, no setup call."
      }
      aside={
        <ul className="space-y-4">
          {perks.map((perk) => (
            <li key={perk} className="flex items-start gap-3 text-base text-ink">
              <span className="mt-2 h-2 w-2 shrink-0 rounded-full bg-primary" aria-hidden />
              {perk}
            </li>
          ))}
        </ul>
      }
    >
      <StartClassroomFlow
        signedIn={Boolean(user)}
        providers={enabledOAuthProviders()}
        existing={existing}
        initialFirstName={firstName}
        initialLastName={lastName}
      />
    </AuthLayout>
  )
}
