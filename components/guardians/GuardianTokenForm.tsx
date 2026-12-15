"use client";

/**
 * The one button a guardian presses, from the link in their email. A press,
 * not the link itself, does the work, because mail scanners open links.
 * Success swaps the form for a confirmation that fades and rises in.
 */

import * as React from "react";
import { AnimatePresence, motion } from "motion/react";
import { CheckCircle2 } from "lucide-react";
import { FormError, SubmitButton } from "@/components/auth/fields";
import { confirmGuardianAction, unsubscribeGuardianAction } from "@/app/actions/guardians";

export function GuardianTokenForm({
  kind,
  token,
  studentName,
  hasPhone,
}: {
  kind: "confirm" | "unsubscribe";
  token: string;
  studentName: string;
  hasPhone: boolean;
}) {
  const [sms, setSms] = React.useState(false);
  const [error, setError] = React.useState("");
  const [done, setDone] = React.useState(false);
  const [pending, startTransition] = React.useTransition();

  function submit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    startTransition(async () => {
      const result = kind === "confirm" ? await confirmGuardianAction(token, sms) : await unsubscribeGuardianAction(token);
      if ("error" in result) setError(result.error ?? "Something went wrong.");
      else setDone(true);
    });
  }

  return (
    <AnimatePresence mode="wait">
      {done ? (
        <motion.div
          key="done"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex items-start gap-3 rounded-card border border-success/25 bg-success/[0.07] p-4 text-sm text-ink"
          role="status"
        >
          <CheckCircle2 className="mt-0.5 shrink-0 text-success" size={18} aria-hidden />
          <p>
            {kind === "confirm"
              ? `Done. You will get ${studentName}'s first summary on Friday. Every email has a link to stop them.`
              : `Done. You will not receive any more summaries about ${studentName}.`}
          </p>
        </motion.div>
      ) : (
        <motion.form key="form" onSubmit={submit} exit={{ opacity: 0 }} className="space-y-4">
          {kind === "confirm" && hasPhone && (
            <label className="flex items-start gap-3 rounded-card border border-line bg-surface p-4 text-sm text-ink">
              <input type="checkbox" checked={sms} onChange={(event) => setSms(event.target.checked)} className="mt-0.5 h-4 w-4 accent-primary" />
              <span>
                Also send me a one-line text each week
                <span className="block text-xs text-ink-muted">Standard network rates may apply. The link in every email stops texts and emails together.</span>
              </span>
            </label>
          )}
          <FormError>{error}</FormError>
          <SubmitButton loading={pending} className={kind === "unsubscribe" ? "bg-danger hover:bg-danger/90" : undefined}>
            {kind === "confirm" ? "Yes, send me weekly summaries" : "Stop the weekly summaries"}
          </SubmitButton>
        </motion.form>
      )}
    </AnimatePresence>
  );
}
