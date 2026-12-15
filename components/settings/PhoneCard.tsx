"use client";

/**
 * Phone & text messages. Three steps in one card: enter number → enter the
 * six-digit code → choose SMS and/or WhatsApp. Steps cross-fade (AnimatePresence
 * mode="wait"); the code field is one large, spaced input (inputMode numeric,
 * autocomplete one-time-code so phones offer the code from the SMS).
 * Solid panel: rounded-panel border-line bg-surface p-6, max-w-2xl.
 */

import * as React from "react";
import { AnimatePresence, motion } from "motion/react";
import { MessageSquareText, ShieldCheck } from "lucide-react";
import { Field, FormError, FormNotice, SubmitButton, TextInput } from "@/components/auth/fields";
import {
  removePhoneAction,
  requestPhoneCodeAction,
  setTextOptInsAction,
  verifyPhoneCodeAction,
} from "@/app/actions/contacts";

export interface PhoneState {
  masked: string | null;
  verified: boolean;
  sms: boolean;
  whatsapp: boolean;
}

const step = { initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0, y: -6 } };

export function PhoneCard({ initial, textingOn, whatsappOn }: { initial: PhoneState; textingOn: boolean; whatsappOn: boolean }) {
  const [state, setState] = React.useState(initial);
  const [stage, setStage] = React.useState<"number" | "code" | "done">(initial.verified ? "done" : "number");
  const [phone, setPhone] = React.useState("");
  const [code, setCode] = React.useState("");
  const [error, setError] = React.useState("");
  const [notice, setNotice] = React.useState("");
  const [pending, startTransition] = React.useTransition();

  function run(work: () => Promise<void>) {
    setError("");
    setNotice("");
    startTransition(work);
  }

  const sendCode = (event: React.FormEvent) => {
    event.preventDefault();
    run(async () => {
      const result = await requestPhoneCodeAction(phone);
      if ("error" in result) return setError(result.error ?? "");
      setState((current) => ({ ...current, masked: result.masked, verified: false }));
      setStage("code");
      setNotice(`We texted a code to ${result.masked}.`);
    });
  };

  const verify = (event: React.FormEvent) => {
    event.preventDefault();
    run(async () => {
      const result = await verifyPhoneCodeAction(code);
      if ("error" in result) return setError(result.error ?? "");
      setState((current) => ({ ...current, verified: true, sms: true }));
      setStage("done");
      setCode("");
      setNotice("Number verified. You will get due-date reminders by text.");
    });
  };

  const toggle = (next: { sms: boolean; whatsapp: boolean }) =>
    run(async () => {
      const result = await setTextOptInsAction(next);
      if ("error" in result) return setError(result.error ?? "");
      setState((current) => ({ ...current, ...next }));
    });

  const remove = () =>
    run(async () => {
      await removePhoneAction();
      setState({ masked: null, verified: false, sms: false, whatsapp: false });
      setStage("number");
    });

  return (
    <section className="max-w-2xl rounded-panel border border-line bg-surface p-6 shadow-sm" aria-labelledby="phone-title">
      <div className="flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary-soft text-primary">
          <MessageSquareText size={18} aria-hidden />
        </span>
        <div>
          <h2 id="phone-title" className="font-semibold text-ink">
            Phone & text messages
          </h2>
          <p className="text-sm text-ink-muted">Due-date reminders by SMS{whatsappOn ? " or WhatsApp" : ""}, for when you are away from email.</p>
        </div>
      </div>

      {!textingOn ? (
        <p className="mt-4 rounded-xl bg-canvas-sunken px-4 py-3 text-sm text-ink-muted">Your school has not switched on text messages yet.</p>
      ) : (
        <div className="mt-5 space-y-4">
          <AnimatePresence mode="wait" initial={false}>
            {stage === "number" && (
              <motion.form key="number" {...step} onSubmit={sendCode} className="space-y-4">
                <Field label="Mobile number" htmlFor="phone" hint="We text a code to check it is yours.">
                  <TextInput
                    id="phone"
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    placeholder="0803 123 4567"
                    value={phone}
                    onChange={(event) => setPhone(event.target.value)}
                    required
                  />
                </Field>
                <SubmitButton loading={pending} className="sm:w-auto sm:px-6">
                  Text me a code
                </SubmitButton>
              </motion.form>
            )}

            {stage === "code" && (
              <motion.form key="code" {...step} onSubmit={verify} className="space-y-4">
                <Field label={`Code sent to ${state.masked}`} htmlFor="code">
                  <TextInput
                    id="code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9 ]{6,7}"
                    maxLength={7}
                    placeholder="123456"
                    value={code}
                    onChange={(event) => setCode(event.target.value)}
                    className="text-center font-mono text-2xl tracking-[0.5em]"
                    required
                  />
                </Field>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <SubmitButton loading={pending} className="sm:w-auto sm:px-6">
                    Verify
                  </SubmitButton>
                  <button
                    type="button"
                    onClick={() => setStage("number")}
                    className="rounded-card px-4 py-3 text-sm font-semibold text-ink-muted hover:text-ink"
                  >
                    Use a different number
                  </button>
                </div>
              </motion.form>
            )}

            {stage === "done" && (
              <motion.div key="done" {...step} className="space-y-3">
                <p className="flex items-center gap-2 text-sm text-ink">
                  <ShieldCheck size={16} className="text-success" aria-hidden /> {state.masked} · verified
                </p>
                <label className="flex items-center justify-between gap-3 rounded-xl border border-line px-4 py-3 text-sm text-ink">
                  Reminders by SMS
                  <input
                    type="checkbox"
                    className="h-5 w-5 accent-primary"
                    checked={state.sms}
                    disabled={pending}
                    onChange={(event) => toggle({ sms: event.target.checked, whatsapp: state.whatsapp })}
                  />
                </label>
                {whatsappOn && (
                  <label className="flex items-center justify-between gap-3 rounded-xl border border-line px-4 py-3 text-sm text-ink">
                    Reminders on WhatsApp instead
                    <input
                      type="checkbox"
                      className="h-5 w-5 accent-primary"
                      checked={state.whatsapp}
                      disabled={pending}
                      onChange={(event) => toggle({ sms: state.sms, whatsapp: event.target.checked })}
                    />
                  </label>
                )}
                <button type="button" onClick={remove} className="text-sm font-semibold text-ink-muted hover:text-danger">
                  Remove my number
                </button>
              </motion.div>
            )}
          </AnimatePresence>
          <FormError>{error}</FormError>
          <FormNotice>{notice}</FormNotice>
        </div>
      )}
    </section>
  );
}
