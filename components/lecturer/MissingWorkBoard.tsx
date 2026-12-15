"use client";

/**
 * Lecturer Missing work.
 *
 * Layout: one solid card per past-due item (rounded-2xl bg-surface, dense
 * roster inside stays solid for legibility). Header: kind icon, title, course
 * chip, a progress bar of handed-in vs enrolled. Roster: checkbox rows,
 * 1 col → sm:2 → xl:3. Footer: "Remind selected" (solid primary).
 * Motion: cards stagger in at 50ms; the progress bar grows from 0; a success
 * toast slides in under the card; reminded rows fade their "Remind" state.
 */

import * as React from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import { BellRing, CheckCircle2, FileText, Loader2, Target } from "lucide-react";
import { nudgeStudentsAction } from "@/app/actions/work";
import type { MissingWorkRow } from "@/lib/services/work.service";
import { relativeTo, shortDate } from "@/components/work/relative-time";

const list = { hidden: {}, show: { transition: { staggerChildren: 0.05 } } };
const item = {
  hidden: { opacity: 0, y: 10 },
  show: { opacity: 1, y: 0, transition: { duration: 0.24, ease: "easeOut" as const } },
};

export function MissingWorkBoard({ rows, now }: { rows: MissingWorkRow[]; now: string }) {
  const clock = React.useMemo(() => new Date(now), [now]);
  return (
    <motion.div variants={list} initial="hidden" animate="show" className="space-y-4">
      {rows.map((row) => (
        <MissingCard key={`${row.kind}:${row.id}`} row={row} now={clock} />
      ))}
    </motion.div>
  );
}

function MissingCard({ row, now }: { row: MissingWorkRow; now: Date }) {
  const today = now.toISOString().slice(0, 10);
  const nudgedToday = React.useCallback((at: string | null) => Boolean(at && at.slice(0, 10) === today), [today]);
  const [reminded, setReminded] = React.useState<Set<string>>(
    () => new Set(row.missing.filter((student) => nudgedToday(student.nudgedAt)).map((student) => student.studentId)),
  );
  const remindable = row.missing.filter((student) => !reminded.has(student.studentId));
  const [selected, setSelected] = React.useState<Set<string>>(() => new Set(remindable.map((student) => student.studentId)));
  const [feedback, setFeedback] = React.useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = React.useTransition();

  const handedIn = row.enrolled - row.missing.length;
  const share = row.enrolled ? Math.round((handedIn / row.enrolled) * 100) : 0;
  const Icon = row.kind === "quiz" ? Target : FileText;

  function toggle(studentId: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(studentId)) next.delete(studentId);
      else next.add(studentId);
      return next;
    });
  }

  function remind() {
    const studentIds = [...selected].filter((id) => !reminded.has(id));
    if (studentIds.length === 0) return;
    setFeedback(null);
    startTransition(async () => {
      const result = await nudgeStudentsAction({ kind: row.kind, id: row.id, studentIds });
      if ("error" in result) {
        setFeedback({ ok: false, text: result.error ?? "Could not send the reminder." });
        return;
      }
      setReminded((current) => new Set([...current, ...studentIds]));
      setSelected(new Set());
      setFeedback({
        ok: true,
        text:
          result.sent === 0
            ? "Everyone selected was already reminded today or has since handed in."
            : `Reminded ${result.sent} student${result.sent === 1 ? "" : "s"}.`,
      });
    });
  }

  return (
    <motion.section variants={item} className="rounded-2xl border border-line bg-surface p-5 shadow-sm" aria-labelledby={`missing-${row.id}`}>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-danger/10 text-danger">
            <Icon size={18} aria-hidden />
          </span>
          <div className="min-w-0">
            <span className="rounded-pill bg-canvas-sunken px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
              {row.courseCode}
            </span>
            <h2 id={`missing-${row.id}`} className="mt-1 font-semibold text-ink">
              <Link href={row.href} className="hover:text-primary">
                {row.title}
              </Link>
            </h2>
            {row.dueAt && (
              <p className="text-sm text-ink-muted">
                Was due {relativeTo(row.dueAt, now)} · {shortDate(row.dueAt)}
                {row.acceptsLate && <span className="ml-2 font-medium text-ink">Late work accepted</span>}
              </p>
            )}
          </div>
        </div>
        <div className="w-full sm:w-48">
          <div className="flex justify-between text-xs font-semibold text-ink-muted">
            <span>Handed in</span>
            <span>
              {handedIn}/{row.enrolled}
            </span>
          </div>
          <div
            className="mt-1.5 h-2 overflow-hidden rounded-full bg-canvas-sunken"
            role="progressbar"
            aria-valuenow={share}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={`${share}% handed in`}
          >
            <motion.div
              className="h-full rounded-full bg-success"
              initial={{ width: 0 }}
              animate={{ width: `${share}%` }}
              transition={{ duration: 0.6, ease: "easeOut" }}
            />
          </div>
        </div>
      </div>

      <fieldset className="mt-4">
        <legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-subtle">
          Missing ({row.missing.length})
        </legend>
        <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {row.missing.map((student) => {
            const done = reminded.has(student.studentId);
            return (
              <li key={student.studentId}>
                <label
                  className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 text-sm transition ${
                    done ? "border-line bg-canvas-sunken text-ink-muted" : "border-line hover:border-line-strong"
                  }`}
                >
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-primary"
                    disabled={done}
                    checked={!done && selected.has(student.studentId)}
                    onChange={() => toggle(student.studentId)}
                  />
                  <span className="min-w-0 flex-1 truncate font-medium text-ink">{student.name}</span>
                  {done ? (
                    <span className="inline-flex items-center gap-1 text-xs text-success">
                      <CheckCircle2 size={13} aria-hidden /> Reminded
                    </span>
                  ) : student.nudgedAt ? (
                    <span className="text-xs text-ink-subtle">{relativeTo(student.nudgedAt, now)}</span>
                  ) : null}
                </label>
              </li>
            );
          })}
        </ul>
      </fieldset>

      <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <AnimatePresence>
          {feedback && (
            <motion.p
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              role="status"
              className={`text-sm ${feedback.ok ? "text-success" : "text-danger"}`}
            >
              {feedback.text}
            </motion.p>
          )}
        </AnimatePresence>
        <motion.button
          type="button"
          whileTap={{ scale: 0.97 }}
          onClick={remind}
          disabled={pending || remindable.length === 0 || [...selected].every((id) => reminded.has(id))}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-contrast transition hover:bg-primary-hover disabled:opacity-50 sm:ml-auto"
        >
          {pending ? <Loader2 size={15} className="animate-spin" /> : <BellRing size={15} />}
          {remindable.length === 0 ? "All reminded today" : `Remind selected (${[...selected].filter((id) => !reminded.has(id)).length})`}
        </motion.button>
      </div>
    </motion.section>
  );
}
