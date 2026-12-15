"use client";

/**
 * Guardians who get a weekly summary. List of solid rows (name, email,
 * status pill: Waiting / Receiving) that animate in and out with `layout`;
 * an add form that expands below (height auto via AnimatePresence).
 * Responsive: the form's fields are 1 column, sm:2.
 */

import * as React from "react";
import { AnimatePresence, motion } from "motion/react";
import { Mail, Plus, RotateCw, Trash2, UsersRound } from "lucide-react";
import { Field, FormError, FormNotice, SubmitButton, TextInput } from "@/components/auth/fields";
import { inviteGuardianAction, removeGuardianAction, resendGuardianInviteAction } from "@/app/actions/guardians";

export interface GuardianRow {
  id: string;
  name: string;
  email: string;
  relationship: string | null;
  status: "pending" | "active" | "revoked";
}

export function GuardiansCard({ initial, max }: { initial: GuardianRow[]; max: number }) {
  const [rows, setRows] = React.useState(initial.filter((row) => row.status !== "revoked"));
  const [adding, setAdding] = React.useState(false);
  const [error, setError] = React.useState("");
  const [notice, setNotice] = React.useState("");
  const [pending, startTransition] = React.useTransition();

  function invite(formData: FormData) {
    setError("");
    setNotice("");
    const payload = {
      name: String(formData.get("name") || ""),
      email: String(formData.get("email") || ""),
      phone: String(formData.get("phone") || "") || undefined,
      relationship: String(formData.get("relationship") || "") || undefined,
    };
    startTransition(async () => {
      const result = await inviteGuardianAction(payload);
      if ("error" in result) return setError(result.error ?? "");
      setRows((current) => [
        ...current,
        { id: `new-${Date.now()}`, name: payload.name, email: payload.email, relationship: payload.relationship ?? null, status: "pending" },
      ]);
      setAdding(false);
      setNotice(`Invitation sent to ${payload.email}. Nothing is sent to them until they confirm.`);
    });
  }

  function remove(row: GuardianRow) {
    startTransition(async () => {
      const result = await removeGuardianAction(row.id);
      if ("error" in result) return setError(result.error ?? "");
      setRows((current) => current.filter((item) => item.id !== row.id));
    });
  }

  function resend(row: GuardianRow) {
    startTransition(async () => {
      const result = await resendGuardianInviteAction(row.id);
      if ("error" in result) return setError(result.error ?? "");
      setNotice(`Invitation sent again to ${row.email}.`);
    });
  }

  return (
    <section className="max-w-2xl rounded-panel border border-line bg-surface p-6 shadow-sm" aria-labelledby="guardians-title">
      <div className="flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary-soft text-primary">
          <UsersRound size={18} aria-hidden />
        </span>
        <div>
          <h2 id="guardians-title" className="font-semibold text-ink">
            Parents & guardians
          </h2>
          <p className="text-sm text-ink-muted">
            A short summary every Friday: missing work, what is due, and new grades. Only people you add, and only after they confirm.
          </p>
        </div>
      </div>

      <ul className="mt-5 space-y-2">
        <AnimatePresence initial={false}>
          {rows.map((row) => (
            <motion.li
              key={row.id}
              layout
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97 }}
              className="flex items-center gap-3 rounded-xl border border-line px-4 py-3"
            >
              <Mail size={16} className="shrink-0 text-ink-subtle" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-ink">
                  {row.name}
                  {row.relationship ? <span className="font-normal text-ink-muted"> · {row.relationship}</span> : null}
                </span>
                <span className="block truncate text-xs text-ink-muted">{row.email}</span>
              </span>
              <span
                className={`rounded-pill px-2.5 py-0.5 text-[11px] font-semibold ${
                  row.status === "active" ? "bg-success/10 text-success" : "bg-warn/10 text-warn"
                }`}
              >
                {row.status === "active" ? "Receiving" : "Waiting to confirm"}
              </span>
              {row.status === "pending" && !row.id.startsWith("new-") && (
                <button type="button" onClick={() => resend(row)} disabled={pending} className="rounded-lg p-1.5 text-ink-subtle hover:text-primary" aria-label={`Send ${row.name}'s invitation again`}>
                  <RotateCw size={15} />
                </button>
              )}
              {!row.id.startsWith("new-") && (
                <button type="button" onClick={() => remove(row)} disabled={pending} className="rounded-lg p-1.5 text-ink-subtle hover:text-danger" aria-label={`Stop sending to ${row.name}`}>
                  <Trash2 size={15} />
                </button>
              )}
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>

      <AnimatePresence initial={false}>
        {adding ? (
          <motion.form
            key="form"
            action={invite}
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            className="mt-4 grid gap-4 overflow-hidden sm:grid-cols-2"
          >
            <Field label="Name" htmlFor="g-name">
              <TextInput id="g-name" name="name" required maxLength={120} autoComplete="off" />
            </Field>
            <Field label="Relationship" htmlFor="g-rel" hint="Optional">
              <TextInput id="g-rel" name="relationship" maxLength={40} placeholder="Mother, uncle, sponsor…" />
            </Field>
            <Field label="Email" htmlFor="g-email">
              <TextInput id="g-email" name="email" type="email" required autoComplete="off" />
            </Field>
            <Field label="Phone" htmlFor="g-phone" hint="Optional, for a weekly text">
              <TextInput id="g-phone" name="phone" type="tel" inputMode="tel" placeholder="0803 123 4567" />
            </Field>
            <div className="flex flex-col gap-2 sm:col-span-2 sm:flex-row">
              <SubmitButton loading={pending} className="sm:w-auto sm:px-6">
                Send invitation
              </SubmitButton>
              <button type="button" onClick={() => setAdding(false)} className="rounded-card px-4 py-3 text-sm font-semibold text-ink-muted hover:text-ink">
                Cancel
              </button>
            </div>
          </motion.form>
        ) : rows.length < max ? (
          <motion.button
            key="add"
            type="button"
            whileTap={{ scale: 0.97 }}
            onClick={() => setAdding(true)}
            className="mt-4 inline-flex items-center gap-2 rounded-xl border border-dashed border-line-strong px-4 py-2.5 text-sm font-semibold text-ink transition hover:border-primary hover:text-primary"
          >
            <Plus size={15} /> Add a parent or guardian
          </motion.button>
        ) : null}
      </AnimatePresence>
      <div className="mt-4 space-y-2">
        <FormError>{error}</FormError>
        <FormNotice>{notice}</FormNotice>
      </div>
    </section>
  );
}
