"use client";

/**
 * Student To-do: Assigned · Missing · Done.
 *
 * Layout: glass summary strip of three count tiles (grid-cols-3, tap a tile to
 * switch tab) over a solid list of work cards (rounded-2xl bg-surface). Cards
 * are one column on mobile, two from lg. Tabs use a shared `layoutId` pill;
 * the list re-staggers (40ms) on each tab change; cards lift 2px on hover.
 * Missing work is tinted danger, with "Still accepted" when late work is.
 */

import * as React from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import { AlertCircle, CheckCircle2, ChevronRight, Clock, FileText, Target } from "lucide-react";
import type { StudentWorkRow } from "@/lib/services/work.service";
import type { WorkStatus } from "@/lib/work/queue";
import { relativeTo, shortDate } from "@/components/work/relative-time";

const TABS: { id: WorkStatus; label: string; icon: typeof Clock; tone: string }[] = [
  { id: "assigned", label: "Assigned", icon: Clock, tone: "text-primary" },
  { id: "missing", label: "Missing", icon: AlertCircle, tone: "text-danger" },
  { id: "done", label: "Done", icon: CheckCircle2, tone: "text-success" },
];

const list = { hidden: {}, show: { transition: { staggerChildren: 0.04 } } };
const card = {
  hidden: { opacity: 0, y: 8 },
  show: { opacity: 1, y: 0, transition: { duration: 0.22, ease: "easeOut" as const } },
};

export function TodoBoard({ work, now }: { work: Record<WorkStatus, StudentWorkRow[]>; now: string }) {
  const clock = React.useMemo(() => new Date(now), [now]);
  const [tab, setTab] = React.useState<WorkStatus>(work.missing.length > 0 ? "missing" : "assigned");
  const rows = work[tab];

  return (
    <div className="space-y-5">
      <div className="glass grid grid-cols-3 gap-2 rounded-panel p-2" role="tablist" aria-label="Work by status">
        {TABS.map(({ id, label, icon: Icon, tone }) => {
          const active = tab === id;
          return (
            <button
              key={id}
              role="tab"
              aria-selected={active}
              aria-controls="todo-panel"
              onClick={() => setTab(id)}
              className="relative rounded-2xl px-3 py-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            >
              {active && (
                <motion.span
                  layoutId="todo-tab"
                  className="absolute inset-0 rounded-2xl bg-surface shadow-sm"
                  transition={{ type: "spring", stiffness: 420, damping: 34 }}
                />
              )}
              <span className="relative flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-ink-muted">
                <Icon size={14} className={tone} aria-hidden /> {label}
              </span>
              <span className={`relative mt-1 block font-outfit text-2xl font-semibold ${active ? "text-ink" : "text-ink-muted"}`}>
                {work[id].length}
              </span>
            </button>
          );
        })}
      </div>

      <div id="todo-panel" role="tabpanel" aria-live="polite">
        <AnimatePresence mode="wait">
          <motion.ul
            key={tab}
            variants={list}
            initial="hidden"
            animate="show"
            exit={{ opacity: 0, transition: { duration: 0.12 } }}
            className="grid gap-3 lg:grid-cols-2"
          >
            {rows.length === 0 ? (
              <motion.li variants={card} className="rounded-2xl border border-dashed border-line-strong bg-surface p-8 text-center lg:col-span-2">
                <p className="font-semibold text-ink">{EMPTY[tab].title}</p>
                <p className="mt-1 text-sm text-ink-muted">{EMPTY[tab].body}</p>
              </motion.li>
            ) : (
              rows.map((row) => <WorkCard key={`${row.kind}:${row.id}`} row={row} now={clock} />)
            )}
          </motion.ul>
        </AnimatePresence>
      </div>
    </div>
  );
}

const EMPTY: Record<WorkStatus, { title: string; body: string }> = {
  assigned: { title: "Nothing coming up", body: "New work from your classes will appear here." },
  missing: { title: "Nothing missing", body: "Every deadline so far is covered. Well done." },
  done: { title: "Nothing handed in yet", body: "Work you turn in moves here." },
};

function WorkCard({ row, now }: { row: StudentWorkRow; now: Date }) {
  const Icon = row.kind === "quiz" ? Target : FileText;
  const missing = row.status === "missing";
  const done = row.status === "done";

  return (
    <motion.li variants={card} whileHover={{ y: -2 }} transition={{ duration: 0.15 }}>
      <Link
        href={row.href}
        className={`group flex items-center gap-4 rounded-2xl border bg-surface p-4 shadow-sm transition hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
          missing ? "border-danger/30" : "border-line"
        }`}
      >
        <span
          className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl ${
            missing ? "bg-danger/10 text-danger" : done ? "bg-success/10 text-success" : "bg-primary-soft text-primary"
          }`}
        >
          <Icon size={18} aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="rounded-pill bg-canvas-sunken px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
              {row.courseCode}
            </span>
            <span className="text-[11px] font-medium uppercase tracking-wide text-ink-subtle">{row.kind}</span>
          </span>
          <span className="mt-1 block truncate font-semibold text-ink">{row.title}</span>
          <span className={`mt-0.5 block text-sm ${missing ? "text-danger" : "text-ink-muted"}`}>
            {done
              ? doneLabel(row, now)
              : row.dueAt
                ? `${missing ? "Was due" : "Due"} ${relativeTo(row.dueAt, now)} · ${shortDate(row.dueAt)}`
                : "No due date"}
            {missing && row.acceptsLate && <span className="ml-2 font-semibold text-ink">Still accepted</span>}
          </span>
        </span>
        <ChevronRight size={18} className="shrink-0 text-ink-subtle transition group-hover:translate-x-0.5 group-hover:text-primary" aria-hidden />
      </Link>
    </motion.li>
  );
}

function doneLabel(row: StudentWorkRow, now: Date) {
  const parts: string[] = [];
  if (row.turnedIn?.at) parts.push(`Turned in ${relativeTo(row.turnedIn.at, now)}`);
  else parts.push("Turned in");
  if (row.turnedIn?.late) parts.push("late");
  if (row.turnedIn?.score != null) parts.push(`scored ${row.turnedIn.score}`);
  return parts.join(" · ");
}
