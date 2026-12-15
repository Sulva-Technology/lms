"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { AnimatePresence, motion } from "motion/react"
import { BookOpen, CheckCircle2, Lock, Mail, School, User } from "lucide-react"
import { signUpTeacherAction, startClassroomAction } from "@/app/actions/classroom"
import { Field, FormError, FormNotice, SubmitButton, TextInput } from "@/components/auth/fields"
import { OAuthButtons } from "@/components/auth/OAuthButtons"
import type { OAuthProviderOption } from "@/lib/auth/oauth-providers"

const step = {
  initial: { opacity: 0, x: 16 },
  animate: { opacity: 1, x: 0, transition: { duration: 0.3, ease: [0.16, 1, 0.3, 1] as const } },
  exit: { opacity: 0, x: -16, transition: { duration: 0.2 } },
}

/**
 * The free classroom path in two steps: an account (Google, Microsoft or
 * email), then a name for the classroom and its first class. The second step
 * ends signed in on the classroom's own address.
 */
export function StartClassroomFlow({
  signedIn,
  providers,
  existing,
  initialFirstName = "",
  initialLastName = "",
}: {
  signedIn: boolean
  providers: OAuthProviderOption[]
  existing?: { name: string; url: string } | null
  initialFirstName?: string
  initialLastName?: string
}) {
  const router = useRouter()
  const [error, setError] = React.useState("")
  const [notice, setNotice] = React.useState("")
  const [loading, setLoading] = React.useState(false)
  const [done, setDone] = React.useState(false)

  const signUp = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError("")
    setLoading(true)
    const result = await signUpTeacherAction(new FormData(event.currentTarget))
    setLoading(false)
    if (result.error) return setError(result.error)
    if (result.signedIn) return router.refresh()
    setNotice(result.message || "Check your email to continue.")
  }

  const start = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError("")
    setLoading(true)
    const result = await startClassroomAction(new FormData(event.currentTarget))
    if (result.error || !result.url) {
      setLoading(false)
      return setError(result.error || "We could not create your classroom.")
    }
    setDone(true)
    window.setTimeout(() => window.location.assign(result.url!), 700)
  }

  if (existing) {
    return (
      <motion.div {...step} className="space-y-4">
        <p className="text-ink-muted">
          You already run <span className="font-semibold text-ink">{existing.name}</span>.
        </p>
        <a
          href={existing.url}
          className="flex min-h-12 w-full items-center justify-center rounded-control bg-primary px-4 font-semibold text-primary-contrast transition-colors hover:bg-primary-hover"
        >
          Open my classroom
        </a>
      </motion.div>
    )
  }

  return (
    <AnimatePresence mode="wait">
      {done ? (
        <motion.div
          key="done"
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          className="flex items-center gap-3 rounded-card border border-success/25 bg-success/[0.07] px-4 py-4 font-medium text-success"
          role="status"
        >
          <CheckCircle2 size={22} aria-hidden /> Your classroom is ready. Taking you there…
        </motion.div>
      ) : signedIn ? (
        <motion.form key="classroom" {...step} onSubmit={start} className="space-y-5">
          <FormError>{error}</FormError>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="First name" htmlFor="firstName">
              <TextInput id="firstName" name="firstName" required defaultValue={initialFirstName} autoComplete="given-name" icon={<User size={17} />} />
            </Field>
            <Field label="Last name" htmlFor="lastName">
              <TextInput id="lastName" name="lastName" required defaultValue={initialLastName} autoComplete="family-name" />
            </Field>
          </div>
          <Field label="Classroom name" htmlFor="classroomName" hint="Your students see this. It also becomes your web address.">
            <TextInput id="classroomName" name="classroomName" required minLength={2} maxLength={80} placeholder="Mrs Adeyemi's Science Class" icon={<School size={17} />} />
          </Field>
          <Field label="First class (optional)" htmlFor="className" hint="You can add more classes at any time.">
            <TextInput id="className" name="className" maxLength={80} placeholder="Basic Science, JSS 2" icon={<BookOpen size={17} />} />
          </Field>
          <SubmitButton loading={loading}>{loading ? "Creating your classroom" : "Create my free classroom"}</SubmitButton>
        </motion.form>
      ) : (
        <motion.div key="account" {...step} className="space-y-5">
          <FormError>{error}</FormError>
          <FormNotice>{notice}</FormNotice>
          <OAuthButtons providers={providers} onError={setError} continueTo="/start/classroom" />
          <form onSubmit={signUp} className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="First name" htmlFor="su-first">
                <TextInput id="su-first" name="firstName" required autoComplete="given-name" icon={<User size={17} />} />
              </Field>
              <Field label="Last name" htmlFor="su-last">
                <TextInput id="su-last" name="lastName" required autoComplete="family-name" />
              </Field>
            </div>
            <Field label="Email" htmlFor="su-email">
              <TextInput id="su-email" name="email" type="email" required autoComplete="email" placeholder="you@example.com" icon={<Mail size={17} />} />
            </Field>
            <Field label="Password" htmlFor="su-password" hint="At least 8 characters, with an upper-case letter, a lower-case letter and a number.">
              <TextInput id="su-password" name="password" type="password" required minLength={8} autoComplete="new-password" icon={<Lock size={17} />} />
            </Field>
            <SubmitButton loading={loading}>{loading ? "Creating your account" : "Create free account"}</SubmitButton>
          </form>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
