"use client";

import * as React from "react";
import { AlertTriangle, Check, Loader2, Save, Sparkles } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { suggestFeedbackAction } from "@/app/actions/ai";
import { gradeSubmissionAction } from "@/app/actions/grades";
import { DataTable } from "@/components/ui/data-table";
import { Drawer } from "@/components/ui/drawer";
import { FileList } from "@/components/ui/file-list";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import type { UploadedFile } from "@/components/ui/file-uploader";
import { scoreRubric, type Rubric, type RubricScores } from "@/lib/assessment/rubric";

export type SubmissionRow = {
  id: string;
  student_id: string;
  student_name: string;
  content: string | null;
  file_metadata: UploadedFile[] | null;
  status: string;
  score: number | null;
  feedback: string | null;
  rubric_scores?: RubricScores | null;
  is_late: boolean;
  submitted_at: string | null;
};

type Suggestion = { confidence: "low" | "medium" | "high"; caution: string; reasons: Record<string, string> };

export function SubmissionGradingPanel({
  assignment,
  submissions,
  aiEnabled = false,
}: {
  assignment: { id: string; title: string; totalPoints: number; rubric?: Rubric | null };
  submissions: SubmissionRow[];
  aiEnabled?: boolean;
}) {
  const [rows, setRows] = React.useState(submissions);
  const [active, setActive] = React.useState<SubmissionRow | null>(null);
  const [score, setScore] = React.useState("");
  const [feedback, setFeedback] = React.useState("");
  const [picks, setPicks] = React.useState<RubricScores>({});
  const rubric = assignment.rubric ?? null;
  const tally = React.useMemo(() => (rubric ? scoreRubric(rubric, picks) : null), [rubric, picks]);
  const [error, setError] = React.useState("");
  const [message, setMessage] = React.useState("");
  const [pending, startTransition] = React.useTransition();
  const [drafting, setDrafting] = React.useState(false);
  const [suggestion, setSuggestion] = React.useState<Suggestion | null>(null);

  // Fills the form with the assistant's draft. The lecturer edits and saves.
  async function draftFeedback() {
    if (!active) return;
    const target = active.id;
    setDrafting(true);
    setError("");
    const result = await suggestFeedbackAction(target);
    setDrafting(false);
    if ("error" in result) {
      setError(result.error);
      return;
    }
    setFeedback(result.feedback);
    if (rubric) setPicks((current) => ({ ...current, ...result.rubricScores }));
    else if (result.score != null) setScore(String(result.score));
    setSuggestion({ confidence: result.confidence, caution: result.caution, reasons: result.reasons });
  }

  function open(row: SubmissionRow) {
    setSuggestion(null);
    setActive(row);
    setScore(row.score != null ? String(row.score) : "");
    setFeedback(row.feedback || "");
    setPicks(row.rubric_scores ?? {});
    setError("");
    setMessage("");
  }

  function save() {
    if (!active) return;
    if (tally && !tally.complete) {
      setError("Pick a level for every criterion before saving.");
      return;
    }
    const numericScore = tally ? tally.score : Number(score);

    if (!tally && score.trim() === "" || !Number.isFinite(numericScore) || numericScore < 0 || numericScore > assignment.totalPoints) {
      setError(`Score must be a number between 0 and ${assignment.totalPoints}.`);
      return;
    }

    setError("");
    const target = active;

    startTransition(async () => {
      const result = await gradeSubmissionAction(target.id, {
        score: numericScore,
        feedback,
        ...(tally && { rubricScores: picks }),
      });
      if (!result.success) {
        setError(result.error || "Could not save the grade.");
        return;
      }
      setRows((current) =>
        current.map((row) =>
          row.id === target.id
            ? { ...row, score: result.submission?.score ?? numericScore, feedback, rubric_scores: tally ? picks : row.rubric_scores, status: "graded" }
            : row,
        ),
      );
      setMessage(`Saved grade for ${target.student_name}.`);
      setActive(null);
    });
  }

  const graded = rows.filter((row) => row.score != null).length;

  return (
    <div className="space-y-4">
      <div className="panel flex items-center justify-between rounded-2xl border border-line p-4">
        <div>
          <p className="text-sm font-semibold text-ink">
            {graded} of {rows.length} graded
          </p>
          <p className="text-xs text-ink-muted">Out of {assignment.totalPoints} points.</p>
        </div>
      </div>

      {message && (
        <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/10 px-4 py-3 text-sm text-success">
          {message}
        </div>
      )}

      <DataTable
        data={rows}
        keyExtractor={(row) => row.id}
        columns={[
          {
            key: "student",
            header: "Student",
            cell: (row) => <span className="font-medium text-ink">{row.student_name}</span>,
          },
          {
            key: "submitted",
            header: "Submitted",
            cell: (row) => (row.submitted_at ? new Date(row.submitted_at).toLocaleString() : "—"),
          },
          { key: "late", header: "Late", cell: (row) => (row.is_late ? "Yes" : "No") },
          {
            key: "score",
            header: "Score",
            cell: (row) => (row.score == null ? "Ungraded" : `${row.score}/${assignment.totalPoints}`),
          },
          {
            key: "actions",
            header: "",
            align: "right",
            cell: (row) => (
              <button
                onClick={() => open(row)}
                className="rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-primary-contrast hover:bg-primary-hover"
              >
                {row.score == null ? "Grade" : "Edit grade"}
              </button>
            ),
          },
        ]}
      />

      <Drawer
        isOpen={Boolean(active)}
        onClose={() => setActive(null)}
        title={active ? `Grade — ${active.student_name}` : "Grade"}
        className="max-w-2xl"
      >
        {active && (
          <div className="grid gap-5">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">Written answer</p>
              <p className="mt-2 whitespace-pre-wrap rounded-xl border border-line bg-status-soft p-4 text-sm text-ink">
                {active.content || "No written answer."}
              </p>
            </div>

            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">Attachments</p>
              <div className="mt-2">
                <FileList bucket={STORAGE_BUCKETS.ASSIGNMENT_SUBMISSIONS} files={active.file_metadata || []} />
              </div>
            </div>

            {aiEnabled && (
              <div className="rounded-2xl border border-primary/20 bg-primary-soft p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm text-ink">
                    {suggestion ? "Draft filled in below. Read it, change what you disagree with, then save." : "Let the assistant draft feedback and a mark for you to edit."}
                  </p>
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.96 }}
                    onClick={draftFeedback}
                    disabled={drafting}
                    className="inline-flex items-center gap-1.5 rounded-pill bg-primary px-3 py-1.5 text-xs font-semibold text-primary-contrast transition hover:bg-primary-hover disabled:opacity-60"
                  >
                    {drafting ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
                    {drafting ? "Reading the work…" : suggestion ? "Draft again" : "Draft feedback"}
                  </motion.button>
                </div>
                <AnimatePresence>
                  {suggestion && (suggestion.caution || suggestion.confidence === "low") ? (
                    <motion.p
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      role="status"
                      className="mt-2 flex items-start gap-2 text-xs text-warn"
                    >
                      <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden />
                      <span>
                        {suggestion.confidence === "low" ? "Low confidence. " : ""}
                        {suggestion.caution}
                      </span>
                    </motion.p>
                  ) : null}
                </AnimatePresence>
              </div>
            )}

            {rubric && tally ? (
              <fieldset className="grid gap-3">
                <legend className="flex w-full items-center justify-between text-xs font-semibold uppercase tracking-wide text-ink-subtle">
                  Rubric
                  <span className="rounded-pill bg-primary-soft px-3 py-1 text-sm normal-case tracking-normal text-primary" aria-live="polite">
                    {tally.score} / {tally.max}
                  </span>
                </legend>
                {rubric.map((criterion) => (
                  <div key={criterion.id} className="rounded-2xl border border-line bg-surface p-3">
                    <p className="text-sm font-semibold text-ink">{criterion.title}</p>
                    {criterion.description && <p className="text-xs text-ink-muted">{criterion.description}</p>}
                    {suggestion?.reasons[criterion.id] && (
                      <p className="mt-1 flex items-start gap-1.5 text-xs text-primary">
                        <Sparkles size={12} className="mt-0.5 shrink-0" aria-hidden />
                        {suggestion.reasons[criterion.id]}
                      </p>
                    )}
                    <div role="radiogroup" aria-label={criterion.title} className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                      {criterion.levels.map((level) => {
                        const chosen = picks[criterion.id] === level.id;
                        return (
                          <motion.button
                            key={level.id}
                            type="button"
                            role="radio"
                            aria-checked={chosen}
                            whileTap={{ scale: 0.97 }}
                            onClick={() => setPicks((current) => ({ ...current, [criterion.id]: level.id }))}
                            className={`relative rounded-xl border px-3 py-2 text-left text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
                              chosen
                                ? "border-primary bg-primary-soft text-primary"
                                : "border-line bg-canvas-sunken text-ink hover:border-line-strong"
                            }`}
                          >
                            <span className="block font-semibold">{level.label}</span>
                            <span className="text-xs opacity-80">{level.points} pts</span>
                            {chosen && (
                              <motion.span
                                layoutId={`rubric-pick-${criterion.id}`}
                                className="absolute right-2 top-2 rounded-full bg-primary p-0.5 text-primary-contrast"
                              >
                                <Check size={11} aria-hidden />
                              </motion.span>
                            )}
                          </motion.button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </fieldset>
            ) : (
            <label className="grid gap-2 text-sm font-medium text-ink-muted">
              Score (max {assignment.totalPoints})
              <input
                type="number"
                min={0}
                max={assignment.totalPoints}
                value={score}
                onChange={(event) => setScore(event.target.value)}
                className="rounded-xl border border-line bg-surface px-4 py-3 text-sm text-ink outline-none focus:border-primary"
              />
            </label>
            )}

            <label className="grid gap-2 text-sm font-medium text-ink-muted">
              Feedback
              <textarea
                rows={6}
                value={feedback}
                onChange={(event) => setFeedback(event.target.value)}
                className="rounded-xl border border-line bg-surface px-4 py-3 text-sm text-ink outline-none focus:border-primary"
              />
            </label>

            {error && (
              <div className="rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-danger">
                {error}
              </div>
            )}

            <button
              onClick={save}
              disabled={pending}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-5 py-3 text-sm font-semibold text-primary-contrast hover:bg-primary-hover disabled:opacity-60"
            >
              {pending ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
              Save grade
            </button>
          </div>
        )}
      </Drawer>
    </div>
  );
}
