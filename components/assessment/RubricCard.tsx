"use client";

/**
 * Read-only rubric for students. Before marking it shows what earns points;
 * after marking it highlights the level each criterion landed on.
 *
 * Layout: a solid panel (legibility over glass for dense text); each criterion
 * is a row whose levels wrap as chips (flex-wrap, gap-2). Rows stagger in at
 * 40ms; the awarded level is tinted primary with a check.
 */

import { motion } from "motion/react";
import { Check, ListChecks } from "lucide-react";
import { scoreRubric, type Rubric, type RubricScores } from "@/lib/assessment/rubric";

const list = { hidden: {}, show: { transition: { staggerChildren: 0.04 } } };
const row = {
  hidden: { opacity: 0, y: 6 },
  show: { opacity: 1, y: 0, transition: { duration: 0.2, ease: "easeOut" as const } },
};

export function RubricCard({ rubric, scores }: { rubric: Rubric; scores?: RubricScores | null }) {
  let tally: ReturnType<typeof scoreRubric> | null = null;
  try {
    tally = scores ? scoreRubric(rubric, scores) : null;
  } catch {
    // The rubric changed after marking; show it unmarked rather than wrong.
    tally = null;
  }

  return (
    <section className="panel rounded-card border border-line p-5 sm:p-6" aria-labelledby="rubric-title">
      <div className="flex items-center justify-between gap-3">
        <h2 id="rubric-title" className="flex items-center gap-2 font-outfit text-lg font-semibold text-ink">
          <ListChecks size={18} className="text-primary" aria-hidden /> How this is marked
        </h2>
        {tally && (
          <span className="rounded-pill bg-primary-soft px-3 py-1 text-sm font-semibold text-primary">
            {tally.score} / {tally.max}
          </span>
        )}
      </div>

      <motion.ul variants={list} initial="hidden" animate="show" className="mt-4 divide-y divide-line">
        {rubric.map((criterion) => {
          const awarded = tally?.breakdown.find((item) => item.criterionId === criterion.id)?.level?.id;
          return (
            <motion.li key={criterion.id} variants={row} className="py-3 first:pt-0 last:pb-0">
              <p className="text-sm font-semibold text-ink">{criterion.title}</p>
              {criterion.description && <p className="text-xs text-ink-muted">{criterion.description}</p>}
              <ul className="mt-2 flex flex-wrap gap-2" aria-label={`${criterion.title} levels`}>
                {criterion.levels.map((level) => {
                  const hit = awarded === level.id;
                  return (
                    <li
                      key={level.id}
                      className={`inline-flex items-center gap-1.5 rounded-pill border px-3 py-1 text-xs font-medium ${
                        hit ? "border-primary bg-primary-soft text-primary" : "border-line bg-canvas-sunken text-ink-muted"
                      }`}
                    >
                      {hit && <Check size={12} aria-label="Awarded" />}
                      {level.label} · {level.points}
                    </li>
                  );
                })}
              </ul>
            </motion.li>
          );
        })}
      </motion.ul>
    </section>
  );
}
