"use client";

/**
 * Rubric builder for the assignment drawer.
 *
 * Layout: one solid card per criterion (rounded-2xl, border-line, bg-surface),
 * levels as a responsive grid (1 col → sm:2 → lg:4). The running total sits in
 * a sticky glass summary so the teacher always sees what the work is worth.
 * Motion: criteria enter/leave with a short fade-and-rise (`criterionMotion`)
 * and reflow with `layout`; buttons scale 0.97 on tap.
 */

import { AnimatePresence, motion } from "motion/react";
import { ListChecks, Plus, Trash2, X } from "lucide-react";
import {
  criterionMax,
  newRubricId,
  rubricMaxPoints,
  starterCriterion,
  type Rubric,
  type RubricCriterion,
} from "@/lib/assessment/rubric";

const fieldClass =
  "w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm text-ink outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20";

const criterionMotion = {
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0, transition: { duration: 0.2, ease: "easeOut" as const } },
  exit: { opacity: 0, y: -6, transition: { duration: 0.15 } },
};

export function RubricBuilder({
  value,
  onChange,
}: {
  value: Rubric | null;
  onChange: (next: Rubric | null) => void;
}) {
  const enabled = Boolean(value);
  const rubric = value ?? [];

  function update(index: number, patch: Partial<RubricCriterion>) {
    onChange(rubric.map((criterion, at) => (at === index ? { ...criterion, ...patch } : criterion)));
  }

  return (
    <section className="rounded-2xl border border-line bg-status-soft p-4" aria-labelledby="rubric-heading">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 rounded-xl bg-primary-soft p-2 text-primary">
            <ListChecks size={16} aria-hidden />
          </span>
          <div>
            <h3 id="rubric-heading" className="text-sm font-semibold text-ink">
              Marking rubric
            </h3>
            <p className="text-xs text-ink-muted">
              Criteria and levels. Students see it before they submit, and the score adds itself up.
            </p>
          </div>
        </div>
        <label className="relative inline-flex cursor-pointer items-center">
          <span className="sr-only">Mark with a rubric</span>
          <input
            type="checkbox"
            className="peer sr-only"
            checked={enabled}
            onChange={(event) => onChange(event.target.checked ? [starterCriterion("Understanding")] : null)}
          />
          <span className="h-6 w-11 rounded-full bg-line-strong transition peer-checked:bg-primary peer-focus-visible:ring-2 peer-focus-visible:ring-primary/40" />
          <span className="absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition peer-checked:translate-x-5" />
        </label>
      </div>

      {enabled && (
        <div className="mt-4 space-y-3">
          <AnimatePresence initial={false}>
            {rubric.map((criterion, index) => (
              <motion.div
                key={criterion.id}
                layout
                {...criterionMotion}
                className="rounded-2xl border border-line bg-surface p-4 shadow-sm"
              >
                <div className="flex items-start gap-2">
                  <div className="grid flex-1 gap-2">
                    <input
                      aria-label={`Criterion ${index + 1} title`}
                      placeholder="Criterion, e.g. Use of evidence"
                      value={criterion.title}
                      onChange={(event) => update(index, { title: event.target.value })}
                      className={`${fieldClass} font-semibold`}
                    />
                    <input
                      aria-label={`Criterion ${index + 1} description`}
                      placeholder="What you are looking for (optional)"
                      value={criterion.description ?? ""}
                      onChange={(event) => update(index, { description: event.target.value || undefined })}
                      className={fieldClass}
                    />
                  </div>
                  <span className="shrink-0 rounded-pill bg-primary-soft px-2.5 py-1 text-xs font-semibold text-primary">
                    {criterionMax(criterion)} pts
                  </span>
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.95 }}
                    onClick={() => onChange(rubric.length > 1 ? rubric.filter((_, at) => at !== index) : null)}
                    className="shrink-0 rounded-lg p-2 text-ink-subtle transition hover:bg-danger/10 hover:text-danger"
                    aria-label={`Remove criterion ${criterion.title || index + 1}`}
                  >
                    <Trash2 size={15} />
                  </motion.button>
                </div>

                <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  {criterion.levels.map((level, levelIndex) => (
                    <div key={level.id} className="relative rounded-xl border border-line bg-canvas-sunken p-2">
                      <input
                        aria-label={`Level ${levelIndex + 1} name`}
                        value={level.label}
                        onChange={(event) =>
                          update(index, {
                            levels: criterion.levels.map((item) =>
                              item.id === level.id ? { ...item, label: event.target.value } : item,
                            ),
                          })
                        }
                        className={`${fieldClass} pr-7`}
                      />
                      <div className="mt-2 flex items-center gap-2">
                        <input
                          type="number"
                          min={0}
                          step="0.5"
                          aria-label={`Level ${levelIndex + 1} points`}
                          value={Number.isFinite(level.points) ? level.points : 0}
                          onChange={(event) =>
                            update(index, {
                              levels: criterion.levels.map((item) =>
                                item.id === level.id ? { ...item, points: Math.max(0, Number(event.target.value) || 0) } : item,
                              ),
                            })
                          }
                          className={`${fieldClass} w-20`}
                        />
                        <span className="text-xs text-ink-muted">points</span>
                      </div>
                      {criterion.levels.length > 2 && (
                        <button
                          type="button"
                          onClick={() => update(index, { levels: criterion.levels.filter((item) => item.id !== level.id) })}
                          className="absolute right-3 top-3.5 rounded p-0.5 text-ink-subtle hover:text-danger"
                          aria-label={`Remove level ${level.label || levelIndex + 1}`}
                        >
                          <X size={13} />
                        </button>
                      )}
                    </div>
                  ))}
                  {criterion.levels.length < 6 && (
                    <button
                      type="button"
                      onClick={() =>
                        update(index, { levels: [...criterion.levels, { id: newRubricId(), label: "New level", points: 0 }] })
                      }
                      className="flex min-h-[5.5rem] items-center justify-center gap-1.5 rounded-xl border border-dashed border-line-strong text-xs font-semibold text-ink-muted transition hover:border-primary hover:text-primary"
                    >
                      <Plus size={14} /> Level
                    </button>
                  )}
                </div>
              </motion.div>
            ))}
          </AnimatePresence>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <motion.button
              type="button"
              whileTap={{ scale: 0.97 }}
              disabled={rubric.length >= 20}
              onClick={() => onChange([...rubric, starterCriterion()])}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-line bg-surface px-4 py-2 text-sm font-semibold text-ink transition hover:border-primary hover:text-primary disabled:opacity-50"
            >
              <Plus size={15} /> Add criterion
            </motion.button>
            <p className="glass rounded-pill px-4 py-2 text-sm font-semibold text-ink" aria-live="polite">
              Worth {rubricMaxPoints(rubric)} points
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
