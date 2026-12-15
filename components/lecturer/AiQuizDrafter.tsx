"use client";

/**
 * "Draft with AI" in the quiz editor. The lecturer picks a lesson or pastes
 * notes, chooses how many questions and which types, and gets editable
 * drafts. Nothing is saved until they press "Add to quiz", and every draft
 * goes through the same save action as a hand-written question.
 *
 * Layout: single column inside the editor drawer (max-w-2xl). Controls stack
 * on mobile; type chips wrap. Drafts are solid `bg-surface` cards for
 * legibility; the header strip uses the soft primary tint.
 * Motion: drafts stagger in (40ms), removal collapses with AnimatePresence,
 * the pending state cycles through what the assistant is doing.
 */

import * as React from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check, Loader2, Sparkles, Trash2, Wand2 } from "lucide-react";
import { draftQuizQuestionsAction, listDraftSourcesAction } from "@/app/actions/ai";
import { upsertQuizQuestionAction } from "@/app/actions/quizzes";
import { QUESTION_TYPE_LABELS, QUESTION_TYPES, type QuestionType } from "@/lib/quiz/scoring";
import type { DraftQuestion, Difficulty } from "@/lib/ai/quiz-draft";

const inputClass =
  "w-full rounded-xl border border-line bg-surface px-4 py-3 text-sm text-ink outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20";

const STAGES = ["Reading your material…", "Choosing what to test…", "Writing questions and distractors…", "Checking every answer key…"];

type Source = { id: string; title: string; module: string };
type Draft = DraftQuestion & { keep: boolean };

export function AiQuizDrafter({ quizId, nextIndex, onDone }: { quizId: string; nextIndex: number; onDone: (message: string) => void }) {
  const [sources, setSources] = React.useState<Source[] | null>(null);
  const [configured, setConfigured] = React.useState(true);
  const [lessonId, setLessonId] = React.useState("");
  const [material, setMaterial] = React.useState("");
  const [count, setCount] = React.useState(5);
  const [types, setTypes] = React.useState<QuestionType[]>(["multiple_choice", "boolean", "short_answer"]);
  const [difficulty, setDifficulty] = React.useState<Difficulty>("intermediate");
  const [drafts, setDrafts] = React.useState<Draft[] | null>(null);
  const [note, setNote] = React.useState("");
  const [error, setError] = React.useState("");
  const [drafting, setDrafting] = React.useState(false);
  const [stage, setStage] = React.useState(0);
  const [saving, setSaving] = React.useState(false);
  const [bank, setBank] = React.useState(false);

  React.useEffect(() => {
    let live = true;
    listDraftSourcesAction(quizId).then((result) => {
      if (!live) return;
      if ("lessons" in result && result.lessons) {
        setSources(result.lessons);
        setConfigured(result.configured);
      } else setSources([]);
    });
    return () => {
      live = false;
    };
  }, [quizId]);

  React.useEffect(() => {
    if (!drafting) return;
    const timer = window.setInterval(() => setStage((value) => Math.min(value + 1, STAGES.length - 1)), 6000);
    return () => window.clearInterval(timer);
  }, [drafting]);

  const toggleType = (type: QuestionType) =>
    setTypes((list) => (list.includes(type) ? (list.length > 1 ? list.filter((item) => item !== type) : list) : [...list, type]));

  const draft = async () => {
    setDrafting(true);
    setStage(0);
    setError("");
    setNote("");
    const result = await draftQuizQuestionsAction({ quizId, lessonId: lessonId || undefined, material, count, types, difficulty });
    setDrafting(false);
    if ("error" in result) return setError(result.error);
    setDrafts(result.questions.map((question) => ({ ...question, keep: true })));
    const dropped = result.dropped ? `${result.dropped} draft${result.dropped === 1 ? " was" : "s were"} set aside because the answer key did not check out.` : "";
    setNote([result.note, dropped].filter(Boolean).join(" "));
  };

  const update = (key: string, patch: Partial<Draft>) => setDrafts((list) => list?.map((item) => (item.key === key ? { ...item, ...patch } : item)) ?? null);

  const kept = drafts?.filter((item) => item.keep) ?? [];

  const save = async () => {
    setSaving(true);
    setError("");
    let added = 0;
    for (const [index, item] of kept.entries()) {
      const result = await upsertQuizQuestionAction({
        quizId,
        questionText: item.questionText,
        questionType: item.questionType,
        points: item.points,
        orderIndex: nextIndex + index,
        options: item.options,
        acceptedAnswers: item.acceptedAnswers,
        explanation: item.explanation,
        saveToBank: bank,
        topic: item.topic,
      });
      if (result?.error) {
        setSaving(false);
        setDrafts((list) => list?.filter((draftItem) => !kept.slice(0, index).some((done) => done.key === draftItem.key)) ?? null);
        return setError(`Saved ${added}. "${item.questionText.slice(0, 60)}…" needs a fix: ${result.error}`);
      }
      added += 1;
    }
    setSaving(false);
    onDone(`${added} drafted question${added === 1 ? "" : "s"} added. Read them through before you publish.`);
  };

  if (!configured) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-line p-8 text-center">
        <Sparkles size={24} className="text-primary" aria-hidden />
        <p className="text-sm font-semibold text-ink">The assistant is not switched on yet</p>
        <p className="max-w-sm text-sm text-ink-muted">Your administrator can turn on question drafting by adding an AI key. Writing questions by hand works as normal.</p>
      </div>
    );
  }

  if (drafts) {
    return (
      <div className="grid gap-4">
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-primary/20 bg-primary-soft px-4 py-3">
          <p className="text-sm text-ink">
            <span className="font-semibold">{kept.length} of {drafts.length}</span> drafts selected. Edit anything before adding.
          </p>
          <button type="button" onClick={() => setDrafts(null)} className="text-sm font-semibold text-primary hover:underline">
            Start over
          </button>
        </div>
        {note ? <p className="rounded-xl border border-line bg-canvas-sunken p-3 text-sm text-ink-muted">{note}</p> : null}

        <ul className="grid gap-3">
          <AnimatePresence initial={false}>
            {drafts.map((item, index) => (
              <motion.li
                key={item.key}
                layout
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0, transition: { delay: Math.min(index, 10) * 0.04 } }}
                exit={{ opacity: 0, height: 0, marginBottom: 0 }}
                className={`rounded-2xl border p-4 transition-colors ${item.keep ? "border-line bg-surface" : "border-dashed border-line bg-canvas-sunken opacity-70"}`}
              >
                <div className="flex items-start gap-3">
                  <button
                    type="button"
                    aria-pressed={item.keep}
                    aria-label={item.keep ? "Leave this draft out" : "Include this draft"}
                    onClick={() => update(item.key, { keep: !item.keep })}
                    className={`mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border transition-colors ${item.keep ? "border-primary bg-primary text-primary-contrast" : "border-line bg-surface"}`}
                  >
                    {item.keep ? <Check size={14} /> : null}
                  </button>
                  <div className="grid min-w-0 flex-1 gap-3">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-ink-subtle">
                      <span className="rounded-pill bg-canvas-sunken px-2.5 py-1">{QUESTION_TYPE_LABELS[item.questionType]}</span>
                      {item.topic ? <span>{item.topic}</span> : null}
                      <label className="ml-auto flex items-center gap-1.5">
                        Points
                        <input
                          type="number"
                          min={1}
                          max={100}
                          value={item.points}
                          onChange={(event) => update(item.key, { points: Math.max(1, Number(event.target.value) || 1) })}
                          className="w-16 rounded-lg border border-line bg-surface px-2 py-1 text-sm text-ink"
                        />
                      </label>
                    </div>
                    <label className="sr-only" htmlFor={`${item.key}-text`}>Question</label>
                    <textarea
                      id={`${item.key}-text`}
                      rows={2}
                      value={item.questionText}
                      onChange={(event) => update(item.key, { questionText: event.target.value })}
                      className={inputClass}
                    />
                    {item.options.length ? (
                      <ul className="grid gap-1.5">
                        {item.options.map((option, optionIndex) => (
                          <li key={optionIndex} className="flex items-center gap-2">
                            <span
                              aria-label={option.isCorrect ? "Correct answer" : "Wrong answer"}
                              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs ${option.isCorrect ? "border-success bg-success text-white" : "border-line text-transparent"}`}
                            >
                              <Check size={12} />
                            </span>
                            <input
                              value={option.optionText}
                              readOnly={item.questionType === "boolean"}
                              aria-label={`Option ${optionIndex + 1}`}
                              onChange={(event) =>
                                update(item.key, {
                                  options: item.options.map((entry, i) => (i === optionIndex ? { ...entry, optionText: event.target.value } : entry)),
                                })
                              }
                              className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-primary"
                            />
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {item.questionType === "short_answer" ? (
                      <p className="text-sm text-ink-muted">
                        <span className="font-semibold text-ink">Accepted:</span> {item.acceptedAnswers.join(" · ")}
                      </p>
                    ) : null}
                    {item.explanation ? <p className="text-xs leading-relaxed text-ink-muted">{item.explanation}</p> : null}
                  </div>
                  <button
                    type="button"
                    onClick={() => setDrafts((list) => list?.filter((entry) => entry.key !== item.key) ?? null)}
                    aria-label="Delete this draft"
                    className="rounded-lg p-2 text-ink-subtle hover:bg-danger/10 hover:text-danger"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>

        <label className="flex items-center gap-3 rounded-xl border border-line bg-canvas-sunken p-3 text-sm text-ink">
          <input type="checkbox" checked={bank} onChange={(event) => setBank(event.target.checked)} className="h-4 w-4 accent-primary" />
          Also save them to my question bank
        </label>
        {error ? (
          <p role="alert" className="rounded-xl border border-danger/25 bg-danger/[0.07] p-3 text-sm text-danger">
            {error}
          </p>
        ) : null}
        <button
          type="button"
          disabled={saving || kept.length === 0}
          onClick={save}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-5 py-3 text-sm font-semibold text-primary-contrast transition hover:bg-primary-hover disabled:opacity-50"
        >
          {saving ? <Loader2 size={17} className="animate-spin" /> : <Check size={17} />}
          Add {kept.length || ""} to quiz
        </button>
      </div>
    );
  }

  return (
    <div className="grid gap-4">
      <label className="grid gap-2 text-sm font-medium text-ink-muted">
        Draft from a lesson
        <select value={lessonId} onChange={(event) => setLessonId(event.target.value)} className={inputClass} disabled={sources === null}>
          <option value="">{sources === null ? "Loading lessons…" : sources.length ? "None — use my notes below" : "No lessons with text yet"}</option>
          {sources?.map((lesson) => (
            <option key={lesson.id} value={lesson.id}>
              {lesson.module ? `${lesson.module} · ` : ""}
              {lesson.title}
            </option>
          ))}
        </select>
      </label>
      <label className="grid gap-2 text-sm font-medium text-ink-muted">
        {lessonId ? "Anything to add (optional)" : "Notes or reading to draft from"}
        <textarea
          rows={6}
          value={material}
          onChange={(event) => setMaterial(event.target.value)}
          maxLength={60_000}
          placeholder="Paste lecture notes, a reading, or a summary of what you taught. The more you give, the better the questions."
          className={inputClass}
        />
      </label>

      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium text-ink-muted">Question types</legend>
        <div className="flex flex-wrap gap-2">
          {QUESTION_TYPES.map((type) => {
            const on = types.includes(type);
            return (
              <motion.button
                key={type}
                type="button"
                whileTap={{ scale: 0.96 }}
                aria-pressed={on}
                onClick={() => toggleType(type)}
                className={`rounded-pill border px-3 py-1.5 text-sm font-medium transition-colors ${on ? "border-primary bg-primary-soft text-primary" : "border-line bg-surface text-ink-muted hover:border-line-strong"}`}
              >
                {QUESTION_TYPE_LABELS[type]}
              </motion.button>
            );
          })}
        </div>
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="grid gap-2 text-sm font-medium text-ink-muted">
          How many
          <input type="number" min={1} max={20} value={count} onChange={(event) => setCount(Math.min(20, Math.max(1, Number(event.target.value) || 1)))} className={inputClass} />
        </label>
        <label className="grid gap-2 text-sm font-medium text-ink-muted">
          Level
          <select value={difficulty} onChange={(event) => setDifficulty(event.target.value as Difficulty)} className={inputClass}>
            <option value="introductory">Introductory</option>
            <option value="intermediate">Intermediate</option>
            <option value="advanced">Advanced</option>
          </select>
        </label>
      </div>

      {error ? (
        <p role="alert" className="rounded-xl border border-danger/25 bg-danger/[0.07] p-3 text-sm text-danger">
          {error}
        </p>
      ) : null}

      <button
        type="button"
        disabled={drafting || (!lessonId && material.trim().length < 80)}
        onClick={draft}
        className="inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-5 py-3 text-sm font-semibold text-primary-contrast transition hover:bg-primary-hover disabled:opacity-50"
      >
        {drafting ? <Loader2 size={17} className="animate-spin" /> : <Wand2 size={17} />}
        {drafting ? "Drafting…" : `Draft ${count} question${count === 1 ? "" : "s"}`}
      </button>
      <AnimatePresence mode="wait">
        {drafting ? (
          <motion.p
            key={stage}
            role="status"
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            className="text-center text-sm text-ink-muted"
          >
            {STAGES[stage]} This usually takes under a minute.
          </motion.p>
        ) : (
          <p className="text-center text-xs text-ink-subtle">You review every draft. Nothing reaches students until you add and publish it.</p>
        )}
      </AnimatePresence>
    </div>
  );
}
