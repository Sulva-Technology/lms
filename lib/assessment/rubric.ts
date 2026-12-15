import { z } from "zod";

/**
 * A rubric is the marking scheme for an assignment: criteria, each with
 * levels worth points. Marking picks one level per criterion, and the score is
 * the sum of the picked levels. Stored as `assignments.rubric` (an array) and
 * `assignment_submissions.rubric_scores` (criterion id -> level id).
 */

const id = z.string().min(1).max(40);

export const rubricLevelSchema = z.object({
  id,
  label: z.string().trim().min(1, "Every level needs a name.").max(80),
  points: z.number().min(0).max(1000),
  description: z.string().trim().max(500).optional(),
});

export const rubricCriterionSchema = z.object({
  id,
  title: z.string().trim().min(1, "Every criterion needs a title.").max(120),
  description: z.string().trim().max(500).optional(),
  levels: z.array(rubricLevelSchema).min(2, "Give each criterion at least two levels.").max(6),
});

export const rubricSchema = z
  .array(rubricCriterionSchema)
  .min(1)
  .max(20)
  .superRefine((criteria, ctx) => {
    const seen = new Set<string>();
    for (const criterion of criteria) {
      if (seen.has(criterion.id)) ctx.addIssue({ code: "custom", message: "Criterion ids must be unique." });
      seen.add(criterion.id);
      const levelIds = new Set(criterion.levels.map((level) => level.id));
      if (levelIds.size !== criterion.levels.length) {
        ctx.addIssue({ code: "custom", message: `Levels in "${criterion.title}" must be unique.` });
      }
    }
  });

export const rubricScoresSchema = z.record(z.string(), z.string());

export type RubricLevel = z.infer<typeof rubricLevelSchema>;
export type RubricCriterion = z.infer<typeof rubricCriterionSchema>;
export type Rubric = z.infer<typeof rubricSchema>;
export type RubricScores = z.infer<typeof rubricScoresSchema>;

/** Reads a stored rubric; anything malformed reads as "no rubric". */
export function parseRubric(raw: unknown): Rubric | null {
  if (raw == null) return null;
  const parsed = rubricSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export function criterionMax(criterion: RubricCriterion) {
  return Math.max(0, ...criterion.levels.map((level) => level.points));
}

export function rubricMaxPoints(rubric: Rubric) {
  return round(rubric.reduce((sum, criterion) => sum + criterionMax(criterion), 0));
}

export type RubricResult = {
  score: number;
  max: number;
  complete: boolean;
  missing: string[];
  breakdown: { criterionId: string; title: string; level: RubricLevel | null; max: number }[];
};

/**
 * Totals a marking. Unknown criteria or levels are refused rather than
 * ignored, so a stale form can never award points the rubric does not offer.
 */
export function scoreRubric(rubric: Rubric, scores: RubricScores): RubricResult {
  const known = new Map(rubric.map((criterion) => [criterion.id, criterion]));
  for (const criterionId of Object.keys(scores)) {
    if (!known.has(criterionId)) throw new Error("That rubric has changed. Reload and mark again.");
  }

  const breakdown = rubric.map((criterion) => {
    const levelId = scores[criterion.id];
    const level = levelId ? criterion.levels.find((candidate) => candidate.id === levelId) ?? null : null;
    if (levelId && !level) throw new Error("That rubric has changed. Reload and mark again.");
    return { criterionId: criterion.id, title: criterion.title, level, max: criterionMax(criterion) };
  });

  const missing = breakdown.filter((row) => !row.level).map((row) => row.criterionId);
  return {
    score: round(breakdown.reduce((sum, row) => sum + (row.level?.points ?? 0), 0)),
    max: rubricMaxPoints(rubric),
    complete: missing.length === 0,
    missing,
    breakdown,
  };
}

export function newRubricId() {
  return Math.random().toString(36).slice(2, 10);
}

/** A sensible four-level starting point for a new criterion. */
export function starterCriterion(title = ""): RubricCriterion {
  return {
    id: newRubricId(),
    title,
    levels: [
      { id: newRubricId(), label: "Excellent", points: 10 },
      { id: newRubricId(), label: "Good", points: 7 },
      { id: newRubricId(), label: "Fair", points: 4 },
      { id: newRubricId(), label: "Missing", points: 0 },
    ],
  };
}

function round(value: number) {
  return Math.round(value * 100) / 100;
}
