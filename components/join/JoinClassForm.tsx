"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { AnimatePresence, motion } from "motion/react"
import { ArrowLeft, CheckCircle2, CreditCard, KeyRound, Loader2, Lock, User } from "lucide-react"
import { joinClassAction } from "@/app/actions/join-codes"
import { startClassCheckoutAction } from "@/app/actions/payments"
import { Field, FormError, SubmitButton, TextInput } from "@/components/auth/fields"

/**
 * Enter a class code and join. When the code arrived in a link it is filled in
 * and the student only confirms. Name fields appear only for an account that
 * has no profile and whose sign-in provider supplied no name.
 *
 * A paid class swaps the form for a price panel (spring scale-in, solid
 * surface, lock icon for trust). "Pay" opens the provider's hosted checkout in
 * the same tab; the seat is granted when the provider confirms the payment.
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
  const [payment, setPayment] = React.useState<{ label: string; courseTitle: string; ready: boolean } | null>(null)
  const formData = React.useRef<FormData | null>(null)

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError("")
    setLoading(true)
    formData.current = new FormData(event.currentTarget)
    const result = await joinClassAction(formData.current)
    if ("paymentRequired" in result && result.paymentRequired) {
      setPayment({ label: result.priceLabel, courseTitle: result.courseTitle, ready: result.paymentsReady })
      setLoading(false)
      return
    }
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

  const pay = async () => {
    if (!formData.current) return
    setError("")
    setLoading(true)
    const result = await startClassCheckoutAction(formData.current)
    if ("url" in result && result.url) {
      window.location.assign(result.url)
      return
    }
    if ("redirectTo" in result && result.redirectTo) {
      router.replace(result.redirectTo)
      return
    }
    setError(("error" in result && result.error) || "We could not open the payment page.")
    setLoading(false)
  }

  return (
    <AnimatePresence mode="wait">
      {payment && !joined ? (
        <motion.div
          key="pay"
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, y: -8 }}
          transition={{ type: "spring", stiffness: 380, damping: 30 }}
          className="space-y-5"
        >
          <FormError>{error}</FormError>
          <div className="rounded-card border border-line bg-surface p-5">
            <p className="text-sm font-medium text-ink-muted">{payment.courseTitle}</p>
            <p className="mt-1 text-3xl font-bold text-ink">{payment.label}</p>
            <p className="mt-2 text-sm text-ink-muted">
              One payment to join this class. You are added the moment it clears.
            </p>
          </div>
          {payment.ready ? (
            <>
              <button
                type="button"
                onClick={pay}
                disabled={loading}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-card bg-primary font-semibold text-primary-contrast shadow-lg transition hover:bg-primary-hover active:scale-[0.98] disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
              >
                {loading ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <CreditCard size={18} aria-hidden />}
                {loading ? "Opening secure payment" : `Pay ${payment.label}`}
              </button>
              <p className="flex items-center justify-center gap-1.5 text-xs text-ink-subtle">
                <Lock size={12} aria-hidden /> Card details go only to the payment provider, never to this site.
              </p>
            </>
          ) : (
            <p role="alert" className="text-sm text-warn">
              This class takes payment, but payments are not switched on yet. Tell your teacher.
            </p>
          )}
          <button
            type="button"
            onClick={() => setPayment(null)}
            className="flex items-center gap-1.5 text-sm font-medium text-ink-muted hover:text-ink"
          >
            <ArrowLeft size={15} aria-hidden /> Use a different code
          </button>
        </motion.div>
      ) : joined ? (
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
