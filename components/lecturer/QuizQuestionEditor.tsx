"use client";

import * as React from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check, Library, Loader2, Plus, Search, Trash2 } from "lucide-react";
import {
  addBankQuestionsToQuizAction,
  listQuestionBankAction,
  upsertQuizQuestionAction,
} from "@/app/actions/quizzes";
import { CHOICE_TYPES, QUESTION_TYPE_LABELS, QUESTION_TYPES, type QuestionType } from "@/lib/quiz/scoring";
import type { BankEntry } from "@/lib/services/question-bank.service";
import { AiQuizDrafter } from "@/components/lecturer/AiQuizDrafter";

const inputClass =
  "w-full rounded-xl border border-line bg-surface px-4 py-3 text-sm text-ink outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/20";

type Option = { key: number; text: string; correct: boolean };
let optionKey = 0;
const blankOptions = (count = 4): Option[] => Array.from({ length: count }, () => ({ key: ++optionKey, text: "", correct: false }));

/**
 * Writes one question of any type, or pulls questions in from the bank. The
 * form changes shape with the type: options with one or several correct
 * answers, accepted answers for short answers, nothing to key for essays.
 */
export function QuizQuestionEditor({
  quizId,
  nextIndex,
  onDone,
}: {
  quizId: string;
  nextIndex: number;
  onDone: (message: string) => void;
}) {
  const [tab, setTab] = React.useState<"write" | "bank" | "ai">("write");
  const [type, setType] = React.useState<QuestionType>("multiple_choice");
  const [options, setOptions] = React.useState<Option[]>(blankOptions());
  const [error, setError] = React.useState("");
  const [pending, setPending] = React.useState(false);

  const isChoice = CHOICE_TYPES.includes(type);
  const single = type !== "multi_select";

  const changeType = (next: QuestionType) => {
    setType(next);
    if (next === "boolean") {
      setOptions([
        { key: ++optionKey, text: "True", correct: true },
        { key: ++optionKey, text: "False", correct: false },
      ]);
    } else if (type === "boolean") setOptions(blankOptions());
  };

  const toggleCorrect = (key: number) =>
    setOptions((list) =>
      list.map((option) =>
        single ? { ...option, correct: option.key === key } : option.key === key ? { ...option, correct: !option.correct } : option,
      ),
    );

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError("");
    const result = await upsertQuizQuestionAction({
      quizId,
      questionText: String(form.get("questionText") || ""),
      questionType: type,
      points: Number(form.get("points") || 1),
      orderIndex: nextIndex,
      options: isChoice
        ? options.filter((option) => option.text.trim()).map((option) => ({ optionText: option.text.trim(), isCorrect: option.correct }))
        : [],
      acceptedAnswers: String(form.get("acceptedAnswers") || "")
        .split(/\n|,/)
        .map((value) => value.trim())
        .filter(Boolean),
      explanation: String(form.get("explanation") || ""),
      saveToBank: form.get("saveToBank") === "on",
      shareInBank: form.get("shareInBank") === "on",
      topic: String(form.get("topic") || ""),
    });
    setPending(false);
    if (result?.error) return setError(result.error);
    onDone(result.bankError ? `Question saved. ${result.bankError}` : "Question saved.");
  };

  return (
    <div className="grid gap-5">
      <div role="tablist" aria-label="How to add a question" className="grid grid-cols-3 gap-1 rounded-xl border border-line bg-canvas-sunken p-1">
        {(["write", "bank", "ai"] as const).map((value) => (
          <button
            key={value}
            role="tab"
            type="button"
            aria-selected={tab === value}
            onClick={() => setTab(value)}
            className={`relative rounded-lg px-3 py-2 text-sm font-semibold transition-colors ${tab === value ? "text-ink" : "text-ink-muted hover:text-ink"}`}
          >
            {tab === value ? <motion.span layoutId="question-tab" className="absolute inset-0 rounded-lg bg-surface shadow-sm" /> : null}
            <span className="relative">{value === "write" ? "Write" : value === "bank" ? "Question bank" : "Draft with AI"}</span>
          </button>
        ))}
      </div>

      {tab === "ai" ? (
        <AiQuizDrafter quizId={quizId} nextIndex={nextIndex} onDone={onDone} />
      ) : tab === "bank" ? (
        <BankPicker quizId={quizId} onDone={onDone} />
      ) : (
        <form onSubmit={submit} className="grid gap-4">
          <label className="grid gap-2 text-sm font-medium text-ink-muted">
            Question type
            <select value={type} onChange={(event) => changeType(event.target.value as QuestionType)} className={inputClass}>
              {QUESTION_TYPES.map((value) => (
                <option key={value} value={value}>
                  {QUESTION_TYPE_LABELS[value]}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-2 text-sm font-medium text-ink-muted">
            Question
            <textarea name="questionText" rows={3} required minLength={3} className={inputClass} />
          </label>
          <label className="grid gap-2 text-sm font-medium text-ink-muted">
            Points
            <input name="points" type="number" min={1} max={1000} defaultValue={type === "essay" ? 10 : 1} className={inputClass} />
          </label>

          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={isChoice ? "choice" : type}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18 }}
              className="grid gap-3"
            >
              {isChoice ? (
                <fieldset className="grid gap-3">
                  <legend className="mb-1 text-sm font-medium text-ink-muted">
                    Options · {single ? "select the one correct answer" : "tick every correct answer"}
                  </legend>
                  {options.map((option, index) => (
                    <div key={option.key} className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => toggleCorrect(option.key)}
                        aria-pressed={option.correct}
                        aria-label={`Mark option ${index + 1} correct`}
                        className={`flex h-10 w-10 shrink-0 items-center justify-center border transition-colors ${single ? "rounded-full" : "rounded-lg"} ${option.correct ? "border-success bg-success text-white" : "border-line bg-surface text-transparent hover:border-success/60"}`}
                      >
                        <Check size={16} />
                      </button>
                      <input
                        value={option.text}
                        onChange={(event) => setOptions((list) => list.map((item) => (item.key === option.key ? { ...item, text: event.target.value } : item)))}
                        readOnly={type === "boolean"}
                        placeholder={`Option ${index + 1}`}
                        aria-label={`Option ${index + 1}`}
                        className={inputClass}
                      />
                      {type !== "boolean" && options.length > 2 ? (
                        <button
                          type="button"
                          onClick={() => setOptions((list) => list.filter((item) => item.key !== option.key))}
                          aria-label={`Remove option ${index + 1}`}
                          className="rounded-lg p-2 text-ink-subtle hover:bg-danger/10 hover:text-danger"
                        >
                          <Trash2 size={15} />
                        </button>
                      ) : null}
                    </div>
                  ))}
                  {type !== "boolean" && options.length < 8 ? (
                    <button
                      type="button"
                      onClick={() => setOptions((list) => [...list, ...blankOptions(1)])}
                      className="inline-flex w-fit items-center gap-2 rounded-lg px-2 py-1 text-sm font-semibold text-primary hover:bg-primary/10"
                    >
                      <Plus size={15} /> Add option
                    </button>
                  ) : null}
                </fieldset>
              ) : type === "short_answer" ? (
                <label className="grid gap-2 text-sm font-medium text-ink-muted">
                  Accepted answers
                  <textarea name="acceptedAnswers" rows={3} placeholder={"Abuja\nFCT Abuja"} className={inputClass} />
                  <span className="text-xs font-normal text-ink-subtle">
                    One per line. Case, spacing and a trailing full stop are ignored. Leave empty to mark by hand.
                  </span>
                </label>
              ) : (
                <p className="rounded-xl border border-line bg-canvas-sunken p-3 text-sm text-ink-muted">
                  Essays are marked by you. Answers wait in Review until you give them points and feedback.
                </p>
              )}
            </motion.div>
          </AnimatePresence>

          <label className="grid gap-2 text-sm font-medium text-ink-muted">
            Explanation (optional)
            <textarea name="explanation" rows={2} placeholder="Shown to students after marking." className={inputClass} />
          </label>

          <div className="grid gap-3 rounded-xl border border-line bg-canvas-sunken p-3 text-sm text-ink">
            <label className="flex items-center gap-3">
              <input type="checkbox" name="saveToBank" className="h-4 w-4 accent-primary" /> Also save to my question bank
            </label>
            <label className="flex items-center gap-3">
              <input type="checkbox" name="shareInBank" className="h-4 w-4 accent-primary" /> Share with colleagues at this school
            </label>
            <input name="topic" placeholder="Topic, e.g. Photosynthesis" aria-label="Bank topic" className={inputClass} />
          </div>

          {error ? (
            <p role="alert" className="rounded-xl border border-danger/25 bg-danger/[0.07] p-3 text-sm text-danger">
              {error}
            </p>
          ) : null}
          <button
            disabled={pending}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-5 py-3 text-sm font-semibold text-primary-contrast transition hover:bg-primary-hover disabled:opacity-60"
          >
            {pending ? <Loader2 size={17} className="animate-spin" /> : <Plus size={17} />} Save question
          </button>
        </form>
      )}
    </div>
  );
}

function BankPicker({ quizId, onDone }: { quizId: string; onDone: (message: string) => void }) {
  const [search, setSearch] = React.useState("");
  const [entries, setEntries] = React.useState<BankEntry[] | null>(null);
  const [chosen, setChosen] = React.useState<string[]>([]);
  const [error, setError] = React.useState("");
  const [pending, setPending] = React.useState(false);

  const load = React.useCallback(async (term: string) => {
    const result = await listQuestionBankAction({ search: term });
    if ("entries" in result && result.entries) setEntries(result.entries);
    else setError(("error" in result && result.error) || "Could not load the bank.");
  }, []);

  React.useEffect(() => {
    const timer = window.setTimeout(() => load(search), 250);
    return () => window.clearTimeout(timer);
  }, [search, load]);

  const add = async () => {
    setPending(true);
    const result = await addBankQuestionsToQuizAction({ quizId, bankIds: chosen });
    setPending(false);
    if ("added" in result) onDone(`${result.added} question${result.added === 1 ? "" : "s"} added from the bank.`);
    else setError(result.error || "Could not add those questions.");
  };

  return (
    <div className="grid gap-4">
      <label className="relative">
        <span className="sr-only">Search the question bank</span>
        <Search size={16} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-ink-subtle" aria-hidden />
        <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search questions or topics" className={`${inputClass} pl-10`} />
      </label>
      {entries === null ? (
        <div className="grid gap-2" aria-busy>
          {[0, 1, 2].map((key) => (
            <div key={key} className="h-16 animate-pulse rounded-xl bg-canvas-sunken" />
          ))}
        </div>
      ) : entries.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-line p-6 text-center text-sm text-ink-muted">
          <Library size={22} aria-hidden /> No banked questions yet. Tick “Also save to my question bank” when you write one.
        </div>
      ) : (
        <ul className="grid max-h-[50vh] gap-2 overflow-y-auto pr-1">
          {entries.map((entry, index) => {
            const on = chosen.includes(entry.id);
            return (
              <motion.li key={entry.id} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0, transition: { delay: Math.min(index, 8) * 0.02 } }}>
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => setChosen((list) => (on ? list.filter((id) => id !== entry.id) : [...list, entry.id]))}
                  className={`flex w-full items-start gap-3 rounded-xl border p-3 text-left transition-colors ${on ? "border-primary bg-primary/[0.06]" : "border-line bg-surface hover:border-line-strong"}`}
                >
                  <span className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border ${on ? "border-primary bg-primary text-primary-contrast" : "border-line"}`}>
                    {on ? <Check size={13} /> : null}
                  </span>
                  <span className="min-w-0">
                    <span className="line-clamp-2 text-sm font-medium text-ink">{entry.questionText}</span>
                    <span className="mt-1 block text-xs text-ink-subtle">
                      {QUESTION_TYPE_LABELS[entry.questionType]} · {entry.points} pt{entry.points === 1 ? "" : "s"}
                      {entry.topic ? ` · ${entry.topic}` : ""}
                      {entry.mine ? "" : " · shared by a colleague"}
                    </span>
                  </span>
                </button>
              </motion.li>
            );
          })}
        </ul>
      )}
      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
      <button
        type="button"
        disabled={pending || chosen.length === 0}
        onClick={add}
        className="inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-5 py-3 text-sm font-semibold text-primary-contrast transition hover:bg-primary-hover disabled:opacity-50"
      >
        {pending ? <Loader2 size={17} className="animate-spin" /> : <Library size={17} />}
        Add {chosen.length || ""} to quiz
      </button>
    </div>
  );
}
