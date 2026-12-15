"use client";

/**
 * At risk: students slipping in the lecturer's classes, with the plain
 * reasons behind each flag so the lecturer knows what to say.
 *
 * Layout: three glass summary tiles (grid-cols-3, stacking to one column
 * below sm), a pill row of class filters that scrolls sideways on mobile,
 * then solid `bg-surface` student cards (legible over the ambient mesh).
 * Motion: cards stagger in (30ms) and re-flow with `layout` when filters
 * change; the active filter pill slides with a shared layoutId.
 */

import * as React from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import { AlertOctagon, Eye, Mail, ShieldCheck } from "lucide-react";
import type { RiskSection } from "@/lib/services/risk.service";
import { RISK_LABELS, type RiskLevel } from "@/lib/risk/score";

const LEVEL_STYLE: Record<RiskLevel, string> = {
  high: "border-danger/30 bg-danger/[0.08] text-danger",
  watch: "border-warn/30 bg-warn/[0.1] text-warn",
  ok: "border-success/30 bg-success/[0.08] text-success",
};

export function AtRiskBoard({ sections }: { sections: RiskSection[] }) {
  const [section, setSection] = React.useState<string>("all");
  const [everyone, setEveryone] = React.useState(false);

  const rows = React.useMemo(
    () =>
      sections
        .filter((item) => section === "all" || item.sectionId === section)
        .flatMap((item) => item.students.map((student) => ({ ...student, courseCode: item.courseCode, sectionId: item.sectionId }))),
    [sections, section],
  );
  const counts = { high: 0, watch: 0, ok: 0 } as Record<RiskLevel, number>;
  for (const row of rows) counts[row.assessment.level] += 1;
  const visible = (everyone ? rows : rows.filter((row) => row.assessment.level !== "ok")).sort(
    (a, b) => b.assessment.points - a.assessment.points || a.name.localeCompare(b.name),
  );

  return (
    <div className="grid gap-5">
      <div className="grid gap-3 sm:grid-cols-3">
        {(
          [
            ["high", AlertOctagon, "Need a check-in now"],
            ["watch", Eye, "Worth keeping an eye on"],
            ["ok", ShieldCheck, "On track"],
          ] as const
        ).map(([level, Icon, hint], index) => (
          <motion.div
            key={level}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0, transition: { delay: index * 0.05 } }}
            className="glass rounded-card border border-line p-4"
          >
            <div className="flex items-center justify-between">
              <span className={`inline-flex items-center gap-1.5 rounded-pill border px-2.5 py-1 text-xs font-semibold ${LEVEL_STYLE[level]}`}>
                <Icon size={13} aria-hidden /> {RISK_LABELS[level]}
              </span>
              <span className="text-2xl font-bold tabular-nums text-ink">{counts[level]}</span>
            </div>
            <p className="mt-2 text-xs text-ink-muted">{hint}</p>
          </motion.div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Filter by class" className="-mx-1 flex max-w-full gap-1 overflow-x-auto px-1 pb-1">
          {[{ id: "all", label: "All classes" }, ...sections.map((item) => ({ id: item.sectionId, label: item.courseCode }))].map((tab) => (
            <button
              key={tab.id}
              role="tab"
              type="button"
              aria-selected={section === tab.id}
              onClick={() => setSection(tab.id)}
              className={`relative shrink-0 rounded-pill px-3 py-1.5 text-sm font-semibold transition-colors ${section === tab.id ? "text-primary-contrast" : "text-ink-muted hover:text-ink"}`}
            >
              {section === tab.id ? <motion.span layoutId="risk-tab" className="absolute inset-0 rounded-pill bg-primary" /> : null}
              <span className="relative">{tab.label}</span>
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-sm text-ink-muted">
          <input type="checkbox" checked={everyone} onChange={(event) => setEveryone(event.target.checked)} className="h-4 w-4 accent-primary" />
          Show students on track
        </label>
      </div>

      {visible.length === 0 ? (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="flex flex-col items-center gap-2 rounded-card border border-success/25 bg-success/[0.07] p-8 text-center"
        >
          <ShieldCheck size={26} className="text-success" aria-hidden />
          <p className="font-semibold text-ink">Nobody is slipping right now</p>
          <p className="text-sm text-ink-muted">Students show up here when work goes missing, marks fall, or they stop logging in.</p>
        </motion.div>
      ) : (
        <ul className="grid gap-3">
          <AnimatePresence initial={false}>
            {visible.map((row, index) => (
              <motion.li
                key={`${row.sectionId}:${row.studentId}`}
                layout
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0, transition: { delay: Math.min(index, 12) * 0.03 } }}
                exit={{ opacity: 0, scale: 0.98 }}
                className="rounded-card border border-line bg-surface p-4 shadow-sm"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold text-ink">{row.name}</p>
                    <p className="text-xs text-ink-subtle">
                      {row.courseCode}
                      {row.assessment.average != null ? ` · average ${Math.round(row.assessment.average * 100)}%` : ""}
                      {row.assessment.daysInactive != null ? ` · active ${row.assessment.daysInactive === 0 ? "today" : `${row.assessment.daysInactive}d ago`}` : ""}
                    </p>
                  </div>
                  <span className={`rounded-pill border px-2.5 py-1 text-xs font-semibold ${LEVEL_STYLE[row.assessment.level]}`}>
                    {RISK_LABELS[row.assessment.level]}
                  </span>
                </div>
                {row.assessment.reasons.length ? (
                  <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Why">
                    {row.assessment.reasons.map((reason) => (
                      <li key={reason} className="rounded-pill bg-canvas-sunken px-2.5 py-1 text-xs text-ink-muted">
                        {reason}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {row.assessment.level !== "ok" ? (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {row.email ? (
                      <a
                        href={`mailto:${row.email}?subject=${encodeURIComponent(`Checking in about ${row.courseCode}`)}`}
                        className="inline-flex items-center gap-1.5 rounded-pill border border-line px-3 py-1.5 text-xs font-semibold text-ink transition hover:border-primary hover:text-primary"
                      >
                        <Mail size={13} aria-hidden /> Email {row.name.split(" ")[0]}
                      </a>
                    ) : null}
                    {row.assessment.reasons.some((reason) => reason.includes("missing")) ? (
                      <Link
                        href="/lecturer/missing"
                        className="inline-flex items-center gap-1.5 rounded-pill border border-line px-3 py-1.5 text-xs font-semibold text-ink transition hover:border-primary hover:text-primary"
                      >
                        Nudge about missing work
                      </Link>
                    ) : null}
                  </div>
                ) : null}
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
      )}
    </div>
  );
}
