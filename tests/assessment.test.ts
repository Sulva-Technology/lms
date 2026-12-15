import { describe, expect, it } from 'vitest';
import { createSupabaseStub } from './helpers/supabase-stub';
import { normalizeShortAnswer, scoreAnswer, scoreAttempt, type KeyedQuestion } from '@/lib/quiz/scoring';
import { parseRubric, rubricMaxPoints, rubricSchema, scoreRubric, type Rubric } from '@/lib/assessment/rubric';
import { QuestionBankService } from '@/lib/services/question-bank.service';
import { GradeService } from '@/lib/services/grade.service';

const choice = (type: string, correct: string[], points = 2): KeyedQuestion => ({
  id: `q-${type}`,
  question_type: type,
  points,
  quiz_options: ['a', 'b', 'c'].map((id) => ({ id, is_correct: correct.includes(id) })),
});

describe('quiz scoring', () => {
  it('awards a single-answer question only for the right option', () => {
    expect(scoreAnswer(choice('multiple_choice', ['b']), 'b').pointsAwarded).toBe(2);
    expect(scoreAnswer(choice('multiple_choice', ['b']), 'a').pointsAwarded).toBe(0);
    expect(scoreAnswer(choice('boolean', ['a']), 'a').pointsAwarded).toBe(2);
  });

  it('ignores an option id that is not on the question', () => {
    const result = scoreAnswer(choice('multiple_choice', ['b']), 'forged');
    expect(result).toMatchObject({ selectedOptionId: null, pointsAwarded: 0 });
  });

  it('marks checkboxes all-or-nothing, so ticking every box never wins', () => {
    const q = choice('multi_select', ['a', 'c']);
    expect(scoreAnswer(q, ['c', 'a']).pointsAwarded).toBe(2);
    expect(scoreAnswer(q, ['a']).pointsAwarded).toBe(0);
    expect(scoreAnswer(q, ['a', 'b', 'c']).pointsAwarded).toBe(0);
    expect(scoreAnswer(q, ['a', 'a', 'c']).selectedOptionIds).toEqual(['a', 'c']);
  });

  it('compares short answers without caring about case, spacing or a full stop', () => {
    expect(normalizeShortAnswer('  The   Niger River. ')).toBe('the niger river');
    const q: KeyedQuestion = { id: 's', question_type: 'short_answer', points: 3, accepted_answers: ['Abuja'] };
    expect(scoreAnswer(q, ' abuja. ').pointsAwarded).toBe(3);
    expect(scoreAnswer(q, 'Lagos').pointsAwarded).toBe(0);
    expect(scoreAnswer(q, '').pointsAwarded).toBe(0);
  });

  it('sends a short answer with no key to the lecturer', () => {
    const q: KeyedQuestion = { id: 's', question_type: 'short_answer', points: 3, accepted_answers: [] };
    expect(scoreAnswer(q, 'anything')).toMatchObject({ pointsAwarded: null, needsReview: true });
    expect(scoreAnswer(q, '')).toMatchObject({ needsReview: false });
  });

  it('holds a written essay for marking and scores an empty one zero', () => {
    const q: KeyedQuestion = { id: 'e', question_type: 'essay', points: 10 };
    expect(scoreAnswer(q, 'My essay')).toMatchObject({ pointsAwarded: null, needsReview: true, textAnswer: 'My essay' });
    expect(scoreAnswer(q, '   ')).toMatchObject({ pointsAwarded: 0, needsReview: false });
  });

  it('totals an attempt and flags it when anything waits for review', () => {
    const questions = [
      choice('multiple_choice', ['a'], 4),
      { id: 'e', question_type: 'essay', points: 6 } as KeyedQuestion,
    ];
    const result = scoreAttempt(questions, { 'q-multiple_choice': 'a', e: 'Thoughts' });
    expect(result).toMatchObject({ score: 4, maxScore: 10, percentage: 40, needsReview: true });
  });
});

const rubric: Rubric = [
  {
    id: 'c1',
    title: 'Evidence',
    levels: [
      { id: 'c1-hi', label: 'Strong', points: 6 },
      { id: 'c1-lo', label: 'Weak', points: 2 },
    ],
  },
  {
    id: 'c2',
    title: 'Clarity',
    levels: [
      { id: 'c2-hi', label: 'Clear', points: 4 },
      { id: 'c2-lo', label: 'Muddled', points: 0 },
    ],
  },
];

describe('rubrics', () => {
  it('is worth the best level of every criterion', () => {
    expect(rubricMaxPoints(rubric)).toBe(10);
  });

  it('adds up the picked levels and says what is still unmarked', () => {
    expect(scoreRubric(rubric, { c1: 'c1-hi', c2: 'c2-lo' })).toMatchObject({ score: 6, max: 10, complete: true });
    expect(scoreRubric(rubric, { c1: 'c1-lo' })).toMatchObject({ score: 2, complete: false, missing: ['c2'] });
  });

  it('refuses a level or criterion the rubric does not offer', () => {
    expect(() => scoreRubric(rubric, { c1: 'made-up' })).toThrow(/rubric has changed/);
    expect(() => scoreRubric(rubric, { c9: 'c1-hi' })).toThrow(/rubric has changed/);
  });

  it('rejects a criterion with one level and reads junk as no rubric', () => {
    const broken = [{ id: 'x', title: 'Only', levels: [{ id: 'l', label: 'One', points: 1 }] }];
    expect(rubricSchema.safeParse(broken).success).toBe(false);
    expect(parseRubric({ not: 'an array' })).toBeNull();
    expect(parseRubric(rubric)).toEqual(rubric);
  });
});

describe('GradeService with a rubric', () => {
  const seed = () =>
    createSupabaseStub({
      assignment_submissions: [
        {
          id: 'sub1',
          student_id: 'stu1',
          assignment_id: 'a1',
          assignments: { course_section_id: 'sec1', total_points: 10, title: 'Essay', rubric },
        },
      ],
      course_lecturers: [{ id: 'cl1', course_section_id: 'sec1', lecturer_id: 'lec1' }],
      grade_items: [],
      grades: [],
      audit_logs: [],
    });

  it('scores from the picked levels, not from the number the client sent', async () => {
    const { client, updated, inserted } = seed();
    const result = await new GradeService(client).gradeSubmission('uni1', 'lec1', 'sub1', 10, 'Good', [], {
      c1: 'c1-lo',
      c2: 'c2-hi',
    });
    expect(updated.assignment_submissions[0]).toMatchObject({ score: 6, rubric_scores: { c1: 'c1-lo', c2: 'c2-hi' } });
    expect(inserted.grades[0]).toMatchObject({ score: 6 });
    expect(result.score).toBe(6);
  });

  it('will not save a half-marked rubric', async () => {
    const { client } = seed();
    await expect(
      new GradeService(client).gradeSubmission('uni1', 'lec1', 'sub1', 0, '', [], { c1: 'c1-hi' }),
    ).rejects.toThrow(/every criterion/);
  });
});

describe('QuestionBankService', () => {
  it('keeps options only for choice questions and accepted answers only for short answers', async () => {
    const { client, inserted } = createSupabaseStub({ question_bank: [] });
    const bank = new QuestionBankService(client);
    await bank.save('uni1', 'lec1', {
      questionText: 'Capital?',
      questionType: 'short_answer',
      points: 1,
      options: [{ optionText: 'stray', isCorrect: true }],
      acceptedAnswers: ['Abuja'],
    });
    expect(inserted.question_bank[0]).toMatchObject({ options: [], accepted_answers: ['Abuja'], shared: false });
  });

  it('copies entries into a quiz in the order picked and counts reuse of your own', async () => {
    const { client, inserted, updated } = createSupabaseStub({
      question_bank: [
        { id: 'b1', question_text: 'One', question_type: 'boolean', points: 1, options: [{ text: 'True', isCorrect: true }, { text: 'False', isCorrect: false }], accepted_answers: [], owner_id: 'lec1', times_used: 4, deleted_at: null },
        { id: 'b2', question_text: 'Two', question_type: 'essay', points: 5, options: [], accepted_answers: [], owner_id: 'lec2', times_used: 0, deleted_at: null },
      ],
      quiz_questions: [],
      quiz_options: [],
    });
    const count = await new QuestionBankService(client).addToQuiz({
      universityId: 'uni1',
      quizId: 'quiz1',
      bankIds: ['b2', 'b1'],
      viewerId: 'lec1',
      startIndex: 3,
    });
    expect(count).toBe(2);
    expect(inserted.quiz_questions.map((q) => [q.question_text, q.order_index])).toEqual([
      ['Two', 3],
      ['One', 4],
    ]);
    expect(inserted.quiz_options).toHaveLength(2);
    // A colleague's shared entry is not theirs to count.
    expect(updated.question_bank).toEqual([expect.objectContaining({ times_used: 5 })]);
  });
});
