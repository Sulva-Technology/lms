"use client";

import * as React from "react";
import { AnimatePresence, motion } from "motion/react";
import { CheckCircle2, Loader2, Save, Sparkles } from "lucide-react";
import { suggestAnswerMarkAction } from "@/app/actions/ai";
import { markQuizAnswerAction } from "@/app/actions/quizzes";

export interface ReviewItem {
  id: string;
  studentName: string;
  questionText: string;
  questionType: string;
  order: number;
  maxPoints: number;
  answer: string;
  points: number | null;
  feedback: string;
  needsReview: boolean;
}

/**
 * Marking written answers one at a time. A saved card turns green and drops
 * under the "Marked" filter, so the waiting list visibly shrinks.
 */
export function QuizReviewPanel({ items: initial, aiEnabled = false }: { items: ReviewItem[]; aiEnabled?: boolean }) {
  const [items, setItems] = React.useState(initial);
  const [filter, setFilter] = React.useState<"waiting" | "all">(initial.some((item) => item.needsReview) ? "waiting" : "all");
  const waiting = items.filter((item) => item.needsReview).length;
  const visible = filter === "waiting" ? items.filter((item) => item.needsReview) : items;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter answers">
        {(["waiting", "all"] as const).map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={filter === value}
            onClick={() => setFilter(value)}
            className={`rounded-full px-4 py-2 text-sm font-semibold transition-colors ${filter === value ? "bg-primary text-primary-contrast" : "bg-canvas-sunken text-ink-muted hover:text-ink"}`}
          >
            {value === "waiting" ? `Waiting (${waiting})` : `All (${items.length})`}
          </button>
        ))}
      </div>
      {visible.length === 0 ? (
        <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex items-center gap-2 rounded-card border border-success/25 bg-success/[0.07] p-4 font-medium text-success">
          <CheckCircle2 size={18} /> Everything is marked.
        </motion.p>
      ) : null}
      <AnimatePresence initial={false}>
        {visible.map((item) => (
          <ReviewCard
            key={item.id}
            item={item}
            aiEnabled={aiEnabled}
            onSaved={(points, feedback) =>
              setItems((list) => list.map((row) => (row.id === item.id ? { ...row, points, feedback, needsReview: false } : row)))
            }
          />
        ))}
      </AnimatePresence>
    </div>
  );
}

function ReviewCard({
  item,
  aiEnabled,
  onSaved,
}: {
  item: ReviewItem;
  aiEnabled: boolean;
  onSaved: (points: number, feedback: string) => void;
}) {
  const [points, setPoints] = React.useState(item.points === null ? "" : String(item.points));
  const [feedback, setFeedback] = React.useState(item.feedback);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState("");
  const [suggesting, setSuggesting] = React.useState(false);
  const [suggested, setSuggested] = React.useState<null | "low" | "medium" | "high">(null);

  // Pre-fills the form only; the lecturer still saves the mark.
  const suggest = async () => {
    setSuggesting(true);
    setError("");
    const result = await suggestAnswerMarkAction(item.id);
    setSuggesting(false);
    if ("error" in result) return setError(result.error);
    setPoints(String(result.points));
    setFeedback(result.feedback);
    setSuggested(result.confidence);
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setPending(true);
    setError("");
    const result = await markQuizAnswerAction({ answerId: item.id, points: Number(points), feedback });
    setPending(false);
    if (result?.error) return setError(result.error);
    onSaved(Number(points), feedback);
  };

  return (
    <motion.form
      layout
      onSubmit={save}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, x: 24, transition: { duration: 0.2 } }}
      className={`panel rounded-card p-5 ${item.needsReview ? "" : "border-success/30"}`}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-semibold text-ink">{item.studentName}</p>
        <p className="text-xs text-ink-subtle">Q{item.order + 1} · out of {item.maxPoints}</p>
      </div>
      <p className="mt-2 text-sm font-medium text-ink-muted">{item.questionText}</p>
      <blockquote className="mt-3 whitespace-pre-wrap rounded-xl bg-canvas-sunken p-4 text-sm leading-6 text-ink">
        {item.answer || <span className="text-ink-subtle">No answer given.</span>}
      </blockquote>
      {aiEnabled && item.answer ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <motion.button
            type="button"
            whileTap={{ scale: 0.96 }}
            onClick={suggest}
            disabled={suggesting}
            className="inline-flex items-center gap-1.5 rounded-pill border border-primary/30 bg-primary-soft px-3 py-1.5 text-xs font-semibold text-primary transition hover:border-primary disabled:opacity-60"
          >
            {suggesting ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
            {suggested ? "Suggest again" : "Suggest a mark"}
          </motion.button>
          <AnimatePresence>
            {suggested ? (
              <motion.span
                initial={{ opacity: 0, x: -4 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0 }}
                role="status"
                className={`text-xs ${suggested === "low" ? "text-warn" : "text-ink-subtle"}`}
              >
                Suggested, {suggested} confidence. Check it before saving.
              </motion.span>
            ) : null}
          </AnimatePresence>
        </div>
      ) : null}
      <div className="mt-4 grid gap-3 sm:grid-cols-[140px_1fr_auto] sm:items-end">
        <label className="grid gap-1 text-xs font-medium text-ink-muted">
          Points
          <input
            type="number"
            required
            min={0}
            max={item.maxPoints}
            step="0.5"
            value={points}
            onChange={(event) => setPoints(event.target.value)}
            className="h-11 rounded-xl border border-line bg-surface px-3 text-sm text-ink focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
          />
        </label>
        <label className="grid gap-1 text-xs font-medium text-ink-muted">
          Feedback (optional)
          <input
            value={feedback}
            maxLength={4000}
            onChange={(event) => setFeedback(event.target.value)}
            placeholder="What was good, what to improve"
            className="h-11 rounded-xl border border-line bg-surface px-3 text-sm text-ink focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
          />
        </label>
        <motion.button
          whileTap={{ scale: 0.96 }}
          disabled={pending || points === ""}
          className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-contrast transition hover:bg-primary-hover disabled:opacity-50"
        >
          {pending ? <Loader2 size={16} className="animate-spin" /> : item.needsReview ? <Save size={16} /> : <CheckCircle2 size={16} />}
          {item.needsReview ? "Save mark" : "Update"}
        </motion.button>
      </div>
      {error ? <p role="alert" className="mt-2 text-sm text-danger">{error}</p> : null}
    </motion.form>
  );
}
