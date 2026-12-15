export const QUESTION_TYPES = ['multiple_choice', 'multi_select', 'boolean', 'short_answer', 'essay'] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  multiple_choice: 'Multiple choice',
  multi_select: 'Checkboxes (several correct)',
  boolean: 'True or false',
  short_answer: 'Short answer',
  essay: 'Essay (marked by you)',
};

/** Types answered by choosing options, which need at least two of them. */
export const CHOICE_TYPES: QuestionType[] = ['multiple_choice', 'multi_select', 'boolean'];

export interface KeyedQuestion {
  id: string;
  question_type: string;
  points: number | string | null;
  accepted_answers?: string[] | null;
  quiz_options?: Array<{ id: string; is_correct: boolean }> | null;
}

export type AnswerValue = string | string[] | undefined | null;

export interface ScoredAnswer {
  questionId: string;
  selectedOptionId: string | null;
  selectedOptionIds: string[];
  textAnswer: string | null;
  /** Null until a lecturer marks it. */
  pointsAwarded: number | null;
  needsReview: boolean;
}

/**
 * How a short answer is compared: case, surrounding space, repeated inner
 * space and trailing punctuation never decide whether "Abuja" is right.
 */
export function normalizeShortAnswer(value: string): string {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[.!?,;:]+$/g, '');
}

const asList = (value: AnswerValue): string[] =>
  Array.isArray(value) ? value.filter(Boolean) : value ? [value] : [];

const asText = (value: AnswerValue): string | null => {
  const text = Array.isArray(value) ? value.join(' ') : value;
  const trimmed = (text || '').trim();
  return trimmed ? trimmed.slice(0, 10_000) : null;
};

/**
 * Marks one answer against the key. Choice questions and short answers with
 * accepted answers are marked automatically; essays, and short answers with no
 * key, wait for the lecturer.
 */
export function scoreAnswer(question: KeyedQuestion, value: AnswerValue): ScoredAnswer {
  const points = Number(question.points || 0);
  const type = question.question_type as QuestionType;
  const options = question.quiz_options || [];
  const base = { questionId: question.id, selectedOptionId: null, selectedOptionIds: [] as string[], textAnswer: null };

  if (type === 'multiple_choice' || type === 'boolean') {
    const chosen = asList(value)[0] ?? null;
    const option = options.find((item) => item.id === chosen);
    return { ...base, selectedOptionId: option ? chosen : null, pointsAwarded: option?.is_correct ? points : 0, needsReview: false };
  }

  if (type === 'multi_select') {
    const valid = new Set(options.map((item) => item.id));
    const chosen = [...new Set(asList(value).filter((id) => valid.has(id)))];
    const correct = options.filter((item) => item.is_correct).map((item) => item.id);
    // All or nothing: ticking every box must never be a winning strategy.
    const exact = chosen.length === correct.length && correct.every((id) => chosen.includes(id));
    return { ...base, selectedOptionIds: chosen, pointsAwarded: exact && correct.length > 0 ? points : 0, needsReview: false };
  }

  const text = asText(value);
  if (type === 'short_answer') {
    const accepted = (question.accepted_answers || []).map(normalizeShortAnswer).filter(Boolean);
    if (accepted.length === 0) return { ...base, textAnswer: text, pointsAwarded: null, needsReview: Boolean(text) };
    const right = text !== null && accepted.includes(normalizeShortAnswer(text));
    return { ...base, textAnswer: text, pointsAwarded: right ? points : 0, needsReview: false };
  }

  // Essay. An empty essay is simply zero; there is nothing to review.
  return { ...base, textAnswer: text, pointsAwarded: text ? null : 0, needsReview: Boolean(text) };
}

export function scoreAttempt(questions: KeyedQuestion[], answers: Record<string, AnswerValue>) {
  const scored = questions.map((question) => scoreAnswer(question, answers[question.id]));
  const maxScore = questions.reduce((sum, question) => sum + Number(question.points || 0), 0);
  const score = scored.reduce((sum, answer) => sum + (answer.pointsAwarded ?? 0), 0);
  const needsReview = scored.some((answer) => answer.needsReview);
  return {
    answers: scored,
    score,
    maxScore,
    needsReview,
    percentage: maxScore ? Math.round((score / maxScore) * 100) : 0,
  };
}
