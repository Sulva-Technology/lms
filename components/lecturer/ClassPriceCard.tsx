"use client"

/**
 * ClassPriceCard: the lecturer charges (or stops charging) to join a class.
 *
 * Developer notes
 * - Layout: GlassCard under the class code. md:flex-row: summary on the left,
 *   the form on the right; stacks on mobile. Inputs are solid (bg-surface) for
 *   legibility; the totals tile is the glass summary.
 * - Motion: the "Charging" pill springs in with layout; the saved/error line
 *   slides in with AnimatePresence (opacity + height), 200 ms.
 * - States: payments off (PAYMENT_PROVIDER or keys missing) shows a notice and
 *   disables the switch; a price can still be drafted.
 * - Accessibility: the switch is a real button with aria-pressed; amount has
 *   inputMode="decimal"; messages use role="status"/"alert".
 */

import * as React from "react"
import { AnimatePresence, motion } from "motion/react"
import { BadgeDollarSign, Check, Info, Loader2 } from "lucide-react"
import { setClassPriceAction } from "@/app/actions/payments"
import { GlassCard } from "@/components/ui/glass-card"
import { GlassButton } from "@/components/ui/glass-button"

const CURRENCIES = ["NGN", "GHS", "KES", "ZAR", "USD", "GBP", "EUR"] as const

const money = (minor: number, currency: string) => {
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency, currencyDisplay: "narrowSymbol" }).format(minor / 100)
  } catch {
    return `${currency} ${(minor / 100).toFixed(2)}`
  }
}

export function ClassPriceCard({
  sectionId,
  initialPrice,
  paymentsReady,
  providerLabel,
  paidCount,
  collectedMinor,
}: {
  sectionId: string
  initialPrice: { amount_minor: number; currency: string; active: boolean } | null
  paymentsReady: boolean
  providerLabel: string | null
  paidCount: number
  collectedMinor: number
}) {
  const [amount, setAmount] = React.useState(initialPrice ? (initialPrice.amount_minor / 100).toFixed(2).replace(/\.00$/, "") : "")
  const [currency, setCurrency] = React.useState(initialPrice?.currency || "NGN")
  const [active, setActive] = React.useState(Boolean(initialPrice?.active))
  const [saved, setSaved] = React.useState(initialPrice)
  const [pending, setPending] = React.useState(false)
  const [message, setMessage] = React.useState<{ tone: "ok" | "error"; text: string } | null>(null)

  const save = async (nextActive: boolean) => {
    setPending(true)
    setMessage(null)
    const result = await setClassPriceAction({ sectionId, amount: amount || "0", currency, active: nextActive })
    setPending(false)
    if (result.error || !result.price) {
      setMessage({ tone: "error", text: result.error || "Could not save the price." })
      return
    }
    setSaved(result.price)
    setActive(result.price.active)
    setMessage({
      tone: "ok",
      text: result.price.active
        ? `New students now pay ${money(result.price.amount_minor, result.price.currency)} to join. Students already in the class are not charged.`
        : "This class is free to join again.",
    })
  }

  const collectedCurrency = saved?.currency || currency

  return (
    <GlassCard className="mb-8" aria-labelledby="class-price-heading">
      <div className="flex flex-col gap-6 md:flex-row md:items-start md:justify-between">
        <div className="space-y-3 md:max-w-sm">
          <p id="class-price-heading" className="flex items-center gap-2 text-sm font-semibold text-ink-muted">
            <BadgeDollarSign size={16} aria-hidden /> Price to join
            <AnimatePresence>
              {active && saved?.active ? (
                <motion.span
                  layout
                  initial={{ opacity: 0, scale: 0.8 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.8 }}
                  transition={{ type: "spring", stiffness: 420, damping: 28 }}
                  className="rounded-pill bg-success/10 px-2.5 py-0.5 text-xs font-semibold text-success"
                >
                  Charging
                </motion.span>
              ) : null}
            </AnimatePresence>
          </p>
          <p className="text-sm text-ink-muted">
            Students pay once, on the secure page of {providerLabel || "your payment provider"}, and are in the class the moment the payment clears.
          </p>
          <div className="rounded-card border border-line bg-canvas-sunken px-4 py-3">
            <p className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Collected so far</p>
            <p className="mt-1 text-2xl font-bold text-ink">{money(collectedMinor, collectedCurrency)}</p>
            <p className="text-sm text-ink-muted">
              {paidCount} {paidCount === 1 ? "student" : "students"} paid
            </p>
          </div>
          {!paymentsReady ? (
            <p className="flex items-start gap-2 text-sm text-warn">
              <Info size={16} className="mt-0.5 shrink-0" aria-hidden />
              Payments are not switched on for this site yet, so charging stays off. You can still set the price.
            </p>
          ) : null}
        </div>

        <form
          className="grid w-full gap-3 sm:grid-cols-[7rem_1fr] md:max-w-md"
          onSubmit={(event) => {
            event.preventDefault()
            void save(active)
          }}
        >
          <label className="space-y-1.5">
            <span className="text-sm font-medium text-ink">Currency</span>
            <select
              value={currency}
              onChange={(event) => setCurrency(event.target.value)}
              className="h-11 w-full rounded-card border border-line-strong bg-surface px-3 text-ink focus:outline-none focus:ring-2 focus:ring-primary"
            >
              {CURRENCIES.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1.5">
            <span className="text-sm font-medium text-ink">Amount</span>
            <input
              value={amount}
              onChange={(event) => setAmount(event.target.value.replace(/[^\d.]/g, ""))}
              inputMode="decimal"
              placeholder="5000"
              aria-describedby="class-price-help"
              className="h-11 w-full rounded-card border border-line-strong bg-surface px-3 text-ink focus:outline-none focus:ring-2 focus:ring-primary"
            />
          </label>
          <p id="class-price-help" className="text-xs text-ink-subtle sm:col-span-2">
            The full amount a student pays. Provider fees come out of it.
          </p>
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            <GlassButton type="submit" size="sm" disabled={pending || !amount}>
              {pending ? <Loader2 size={15} className="mr-2 animate-spin" /> : <Check size={15} className="mr-2" />}
              Save price
            </GlassButton>
            <GlassButton
              type="button"
              size="sm"
              variant={active ? "ghost" : "solid"}
              aria-pressed={active}
              disabled={pending || !amount || (!active && !paymentsReady)}
              onClick={() => void save(!active)}
            >
              {active ? "Make it free" : "Start charging"}
            </GlassButton>
          </div>
        </form>
      </div>
      <AnimatePresence>
        {message ? (
          <motion.p
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.2 }}
            role={message.tone === "error" ? "alert" : "status"}
            className={`mt-4 text-sm ${message.tone === "error" ? "text-danger" : "text-success"}`}
          >
            {message.text}
          </motion.p>
        ) : null}
      </AnimatePresence>
    </GlassCard>
  )
}
