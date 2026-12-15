import type { SupabaseLike } from '@/lib/auth/membership';
import { CHOICE_TYPES, type QuestionType } from '@/lib/quiz/scoring';

export interface BankQuestionInput {
  topic?: string | null;
  questionText: string;
  questionType: QuestionType;
  points: number;
  options: Array<{ optionText: string; isCorrect: boolean }>;
  acceptedAnswers: string[];
  explanation?: string | null;
  shared?: boolean;
}

export interface BankEntry {
  id: string;
  topic: string | null;
  questionText: string;
  questionType: QuestionType;
  points: number;
  optionCount: number;
  shared: boolean;
  mine: boolean;
  timesUsed: number;
}

/**
 * The lecturer's reusable questions. Runs as the lecturer so migration 050's
 * policies decide visibility: their own entries, colleagues' shared ones.
 */
export class QuestionBankService {
  constructor(private supabase: SupabaseLike) {}

  async save(universityId: string, ownerId: string, input: BankQuestionInput) {
    const isChoice = CHOICE_TYPES.includes(input.questionType);
    const { data, error } = await this.supabase
      .from('question_bank')
      .insert({
        university_id: universityId,
        owner_id: ownerId,
        topic: input.topic?.trim() || null,
        question_text: input.questionText,
        question_type: input.questionType,
        points: input.points,
        options: isChoice ? input.options.map((o) => ({ text: o.optionText, isCorrect: o.isCorrect })) : [],
        accepted_answers: input.questionType === 'short_answer' ? input.acceptedAnswers : [],
        explanation: input.explanation || null,
        shared: Boolean(input.shared),
      })
      .select('id')
      .single();
    if (error) throw new Error(error.message);
    return data.id as string;
  }

  async list(viewerId: string, search?: string | null): Promise<BankEntry[]> {
    let query = this.supabase
      .from('question_bank')
      .select('id, topic, question_text, question_type, points, options, shared, owner_id, times_used')
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .limit(200);
    const term = search?.trim().replace(/[%_,()]/g, ' ').trim();
    if (term) query = query.or(`question_text.ilike.%${term}%,topic.ilike.%${term}%`);
    const { data, error } = await query;
    if (error) throw new Error(error.message);
    return (data || []).map((row: any) => ({
      id: row.id,
      topic: row.topic,
      questionText: row.question_text,
      questionType: row.question_type,
      points: Number(row.points),
      optionCount: Array.isArray(row.options) ? row.options.length : 0,
      shared: row.shared,
      mine: row.owner_id === viewerId,
      timesUsed: row.times_used,
    }));
  }

  /**
   * Copies bank entries into a quiz. The quiz gets its own rows, so editing a
   * bank entry later never rewrites a quiz students have already sat.
   */
  async addToQuiz(input: { universityId: string; quizId: string; bankIds: string[]; viewerId: string; startIndex: number }) {
    const { data: entries, error } = await this.supabase
      .from('question_bank')
      .select('id, question_text, question_type, points, options, accepted_answers, explanation, owner_id, times_used')
      .in('id', input.bankIds)
      .is('deleted_at', null);
    if (error) throw new Error(error.message);

    const ordered = input.bankIds.map((id) => (entries || []).find((entry: any) => entry.id === id)).filter(Boolean) as any[];
    let index = input.startIndex;
    for (const entry of ordered) {
      const { data: question, error: questionError } = await this.supabase
        .from('quiz_questions')
        .insert({
          university_id: input.universityId,
          quiz_id: input.quizId,
          question_text: entry.question_text,
          question_type: entry.question_type,
          points: entry.points,
          order_index: index,
          accepted_answers: entry.accepted_answers || [],
          explanation: entry.explanation,
        })
        .select('id')
        .single();
      if (questionError) throw new Error(questionError.message);
      index += 1;

      const options = Array.isArray(entry.options) ? entry.options : [];
      if (options.length > 0) {
        const { error: optionError } = await this.supabase.from('quiz_options').insert(
          options.map((option: any) => ({
            university_id: input.universityId,
            question_id: question.id,
            option_text: String(option.text),
            is_correct: Boolean(option.isCorrect),
          })),
        );
        if (optionError) throw new Error(optionError.message);
      }

      if (entry.owner_id === input.viewerId) {
        await this.supabase.from('question_bank').update({ times_used: (entry.times_used || 0) + 1 }).eq('id', entry.id);
      }
    }
    return ordered.length;
  }
}
