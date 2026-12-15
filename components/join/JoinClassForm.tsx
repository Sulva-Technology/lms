"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { AnimatePresence, motion } from "motion/react"
import { CheckCircle2, KeyRound, User } from "lucide-react"
import { joinClassAction } from "@/app/actions/join-codes"
import { Field, FormError, SubmitButton, TextInput } from "@/components/auth/fields"

/**
 * Enter a class code and join. When the code arrived in a link it is filled in
 * and the student only confirms. Name fields appear only for an account that
 * has no profile and whose sign-in provider supplied no name.
 */
export function JoinClassForm({
  initialCode = "",
  askForName = false,
  initialFirstName = "",
  initialLastName = "",
}: {
  initialCode?: string
  askForName?: boolean
  initialFirstName?: string
  initialLastName?: string
}) {
  const router = useRouter()
  const [error, setError] = React.useState("")
  const [loading, setLoading] = React.useState(false)
  const [joined, setJoined] = React.useState<string | null>(null)

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError("")
    setLoading(true)
    const result = await joinClassAction(new FormData(event.currentTarget))
    if (result.error || !result.redirectTo) {
      setError(result.error || "We could not add you to that class.")
      setLoading(false)
      return
    }
    setJoined(result.alreadyEnrolled ? `You are already in ${result.courseTitle}.` : `You joined ${result.courseTitle}.`)
    window.setTimeout(() => {
      router.replace(result.redirectTo!)
      router.refresh()
    }, 900)
  }

  return (
    <AnimatePresence mode="wait">
      {joined ? (
        <motion.div
          key="joined"
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          className="flex items-center gap-3 rounded-card border border-success/25 bg-success/[0.07] px-4 py-4 text-success"
          role="status"
        >
          <CheckCircle2 size={22} aria-hidden />
          <span className="font-medium">{joined} Opening your class…</span>
        </motion.div>
      ) : (
        <motion.form key="form" onSubmit={submit} className="space-y-5" exit={{ opacity: 0, y: -8 }}>
          <FormError>{error}</FormError>
          <Field label="Class code" htmlFor="code" hint="7 letters and numbers, for example ABC-2DEF.">
            <TextInput
              id="code"
              name="code"
              required
              defaultValue={initialCode}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              inputMode="text"
              maxLength={12}
              placeholder="ABC-2DEF"
              icon={<KeyRound size={17} />}
              className="font-mono uppercase tracking-[0.15em]"
            />
          </Field>
          {askForName ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="First name" htmlFor="firstName">
                <TextInput id="firstName" name="firstName" required defaultValue={initialFirstName} autoComplete="given-name" icon={<User size={17} />} />
              </Field>
              <Field label="Last name" htmlFor="lastName">
                <TextInput id="lastName" name="lastName" required defaultValue={initialLastName} autoComplete="family-name" />
              </Field>
            </div>
          ) : null}
          <SubmitButton loading={loading}>{loading ? "Joining" : "Join class"}</SubmitButton>
        </motion.form>
      )}
    </AnimatePresence>
  )
}
