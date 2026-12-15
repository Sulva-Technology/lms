"use client"

import * as React from "react"
import { AnimatePresence, motion } from "motion/react"
import { Check, Copy, Link2, RefreshCw, Users } from "lucide-react"
import { rotateJoinCodeAction, setJoinCodeEnabledAction } from "@/app/actions/join-codes"
import { GlassCard } from "@/components/ui/glass-card"
import { GlassButton } from "@/components/ui/glass-button"

/** "ABC2DEF" reads as "ABC-2DEF" aloud and on a board; joining accepts either. */
const spaced = (code: string) => `${code.slice(0, 3)}-${code.slice(3)}`

/**
 * The lecturer's class code: the fastest way to fill a class. Shows the code
 * large enough to read off a projector, copies the code or a join link, and
 * lets the lecturer draw a new code or close joining.
 */
export function ClassCodeCard({
  sectionId,
  initialCode,
  initialEnabled,
  origin,
}: {
  sectionId: string
  initialCode: string | null
  initialEnabled: boolean
  origin: string
}) {
  const [code, setCode] = React.useState(initialCode)
  const [enabled, setEnabled] = React.useState(initialEnabled)
  const [copied, setCopied] = React.useState<"code" | "link" | null>(null)
  const [pending, setPending] = React.useState(false)
  const [message, setMessage] = React.useState<{ tone: "error" | "ok"; text: string } | null>(null)

  if (!code) return null
  const link = `${origin}/join/${code}`

  const copy = async (what: "code" | "link") => {
    try {
      await navigator.clipboard.writeText(what === "code" ? code : link)
      setCopied(what)
      window.setTimeout(() => setCopied(null), 1800)
    } catch {
      setMessage({ tone: "error", text: "Copy is blocked in this browser. Select the text instead." })
    }
  }

  const rotate = async () => {
    if (!window.confirm("Draw a new code? The old code and link stop working at once.")) return
    setPending(true)
    const result = await rotateJoinCodeAction(sectionId)
    setPending(false)
    if (result.code) {
      setCode(result.code)
      setMessage({ tone: "ok", text: "New code ready. Share it with anyone who has not joined yet." })
    } else setMessage({ tone: "error", text: result.error || "Could not change the code." })
  }

  const toggle = async () => {
    setPending(true)
    const result = await setJoinCodeEnabledAction(sectionId, !enabled)
    setPending(false)
    if (result.success) setEnabled(Boolean(result.enabled))
    else setMessage({ tone: "error", text: result.error || "Could not update joining." })
  }

  return (
    <GlassCard heavy className="mb-8" aria-labelledby="class-code-heading">
      <div className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
        <div className="space-y-2">
          <p id="class-code-heading" className="flex items-center gap-2 text-sm font-semibold text-ink-muted">
            <Users size={16} aria-hidden /> Class code
          </p>
          <AnimatePresence mode="wait">
            <motion.p
              key={code + String(enabled)}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.2 }}
              className={`font-mono text-4xl font-bold tracking-[0.18em] sm:text-5xl ${enabled ? "text-ink" : "text-ink-subtle line-through"}`}
              aria-live="polite"
            >
              {spaced(code)}
            </motion.p>
          </AnimatePresence>
          <p className="text-sm text-ink-muted">
            {enabled
              ? "Students sign in, choose Join a class, and enter this code, or open the link."
              : "Joining is closed. Nobody new can join with this code until you open it again."}
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap md:justify-end">
          <GlassButton size="sm" onClick={() => copy("code")} disabled={!enabled} aria-label="Copy class code">
            {copied === "code" ? <Check size={15} className="mr-2 text-success" /> : <Copy size={15} className="mr-2" />}
            {copied === "code" ? "Copied" : "Copy code"}
          </GlassButton>
          <GlassButton size="sm" onClick={() => copy("link")} disabled={!enabled} aria-label="Copy join link">
            {copied === "link" ? <Check size={15} className="mr-2 text-success" /> : <Link2 size={15} className="mr-2" />}
            {copied === "link" ? "Copied" : "Copy link"}
          </GlassButton>
          <GlassButton size="sm" variant="ghost" onClick={rotate} disabled={pending}>
            <RefreshCw size={15} className={`mr-2 ${pending ? "animate-spin" : ""}`} /> New code
          </GlassButton>
          <GlassButton size="sm" variant={enabled ? "ghost" : "solid"} onClick={toggle} disabled={pending} aria-pressed={!enabled}>
            {enabled ? "Close joining" : "Open joining"}
          </GlassButton>
        </div>
      </div>
      <AnimatePresence>
        {message ? (
          <motion.p
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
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
