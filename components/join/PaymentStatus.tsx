"use client"

/**
 * PaymentStatus: the return page after a hosted checkout.
 *
 * Developer notes
 * - One solid card (bg-surface, rounded-card) so the outcome reads at a glance;
 *   icon tile tinted by state (success / info / danger).
 * - Motion: the card springs in; the pending icon pulses (opacity 1 → 0.4,
 *   1.4 s loop) and the page re-checks every 4 s, up to 15 times, with
 *   router.refresh(), so the student never has to reload by hand.
 * - Accessibility: the state line is role="status" with aria-live="polite".
 */

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { motion } from "motion/react"
import { CheckCircle2, Clock, XCircle } from "lucide-react"

export function PaymentStatus({
  state,
  amountLabel,
  courseTitle,
  courseHref,
  retryHref,
}: {
  state: "paid" | "pending" | "failed" | "cancelled"
  amountLabel: string
  courseTitle: string
  courseHref: string | null
  retryHref: string
}) {
  const router = useRouter()
  const [checks, setChecks] = React.useState(0)

  React.useEffect(() => {
    if (state !== "pending" || checks >= 15) return
    const timer = window.setTimeout(() => {
      setChecks((count) => count + 1)
      router.refresh()
    }, 4000)
    return () => window.clearTimeout(timer)
  }, [state, checks, router])

  const tone =
    state === "paid"
      ? { icon: CheckCircle2, tile: "bg-success/10 text-success", title: "You are in" }
      : state === "pending"
        ? { icon: Clock, tile: "bg-info/10 text-info", title: "Confirming your payment" }
        : { icon: XCircle, tile: "bg-danger/10 text-danger", title: state === "cancelled" ? "Payment not finished" : "Payment did not go through" }
  const Icon = tone.icon

  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.96, y: 8 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      transition={{ type: "spring", stiffness: 360, damping: 30 }}
      className="space-y-5 rounded-card border border-line bg-surface p-6 shadow-sm"
    >
      <div className="flex items-start gap-4">
        <motion.span
          className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${tone.tile}`}
          animate={state === "pending" ? { opacity: [1, 0.4, 1] } : { opacity: 1 }}
          transition={state === "pending" ? { duration: 1.4, repeat: Infinity } : undefined}
        >
          <Icon size={24} aria-hidden />
        </motion.span>
        <div role="status" aria-live="polite">
          <p className="text-lg font-semibold text-ink">{tone.title}</p>
          <p className="mt-1 text-sm text-ink-muted">
            {state === "paid"
              ? `${amountLabel} received. ${courseTitle} is now in your classes.`
              : state === "pending"
                ? checks >= 15
                  ? "The provider has not confirmed yet. You will be added automatically when it does; you can close this page."
                  : `Waiting for the provider to confirm ${amountLabel}. This usually takes a few seconds.`
                : state === "cancelled"
                  ? "No money was taken. You can try again whenever you are ready."
                  : "No seat was given. If money left your account, it is returned by your bank or the provider."}
          </p>
        </div>
      </div>
      {state === "paid" && courseHref ? (
        <Link
          href={courseHref}
          className="flex h-12 w-full items-center justify-center rounded-card bg-primary font-semibold text-primary-contrast transition hover:bg-primary-hover active:scale-[0.98]"
        >
          Open {courseTitle}
        </Link>
      ) : state === "failed" || state === "cancelled" ? (
        <Link
          href={retryHref}
          className="flex h-12 w-full items-center justify-center rounded-card border border-line-strong bg-surface font-semibold text-ink transition hover:bg-canvas-sunken active:scale-[0.98]"
        >
          Try again
        </Link>
      ) : null}
    </motion.div>
  )
}
