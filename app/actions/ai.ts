"use server";

import { z } from "zod";
import { requireRole } from "@/lib/auth/guards";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { rateLimit } from "@/lib/rate-limit";
import { AiError, claudeModel } from "@/lib/ai/claude";
import { AiService } from "@/lib/services/ai.service";
import {
  QUIZ_DRAFT_SYSTEM,
  buildQuizDraftPrompt,
  draftRequestSchema,
  lessonText,
  modelDraftSchema,
  normalizeDrafts,
  type DraftQuestion,
} from "@/lib/ai/quiz-draft";
import {
  FEEDBACK_SYSTEM,
  MARK_SYSTEM,
  buildFeedbackPrompt,
  buildMarkPrompt,
  modelFeedbackSchema,
  modelMarkSchema,
  normalizeFeedback,
  normalizeMark,
  type FeedbackSuggestion,
} from "@/lib/ai/feedback";
import { parseRubric } from "@/lib/assessment/rubric";

/**
 * The assistant's server actions. Each one checks the lecturer teaches the
 * class (through their own RLS-scoped client), rate-limits them, and returns
 * a draft. None of them writes anything a student can see.
 */

type Fail = { error: string };

function service() {
  const model = claudeModel();
  if (!model) return null;
  const limit = Number(process.env.AI_DAILY_LIMIT_PER_SCHOOL);
  return new AiService(createAdminClient(), model, { dailyLimit: Number.isFinite(limit) && limit > 0 ? limit : undefined });
}

const NOT_SET_UP = "The assistant is not switched on for this school yet. Ask your administrator to add an AI key.";

async function guard(userId: string): Promise<Fail | null> {
  const limited = await rateLimit(`ai:${userId}`, 20, 60 * 60_000);
  return limited.success ? null : { error: "You have used the assistant 20 times in the last hour. Try again a little later." };
}

function failure(error: unknown, fallback: string): Fail {
  if (error instanceof AiError) return { error: error.message };
  console.error("[ai action]", error);
  return { error: error instanceof Error && error.message ? error.message : fallback };
}

async function teaches(supabase: Awaited<ReturnType<typeof createClient>>, lecturerId: string, sectionId: string) {
  const { data } = await supabase
    .from("course_lecturers")
    .select("id")
    .eq("lecturer_id", lecturerId)
    .eq("course_section_id", sectionId)
    .maybeSingle();
  return Boolean(data);
}

const one = (value: any) => (Array.isArray(value) ? value[0] : value);

// ---- Lessons to draft from -------------------------------------------------

export async function listDraftSourcesAction(quizId: string) {
  const session = await requireRole("lecturer");
  if (!z.string().uuid().safeParse(quizId).success) return { error: "Unknown quiz." };
  const supabase = await createClient();
  const { data: quiz } = await supabase
    .from("quizzes")
    .select("id, course_section_id, course_sections(course_id)")
    .eq("id", quizId)
    .maybeSingle();
  if (!quiz || !(await teaches(supabase, session.user.id, quiz.course_section_id))) return { error: "You can only draft for your own quizzes." };

  const courseId = one(quiz.course_sections)?.course_id;
  const { data: modules } = await supabase.from("course_modules").select("id, title, order_index").eq("course_id", courseId).is("deleted_at", null);
  const moduleIds = (modules || []).map((row: any) => row.id);
  if (moduleIds.length === 0) return { success: true as const, lessons: [], configured: Boolean(claudeModel()) };
  const { data: lessons } = await supabase
    .from("lessons")
    .select("id, title, module_id, order_index, content")
    .in("module_id", moduleIds)
    .is("deleted_at", null)
    .order("order_index");
  const moduleOrder = new Map((modules || []).map((row: any) => [row.id, row]));
  return {
    success: true as const,
    configured: Boolean(claudeModel()),
    lessons: (lessons || [])
      .filter((row: any) => lessonText(row.content).length >= 80)
      .sort((a: any, b: any) => (moduleOrder.get(a.module_id)?.order_index ?? 0) - (moduleOrder.get(b.module_id)?.order_index ?? 0) || a.order_index - b.order_index)
      .map((row: any) => ({ id: row.id as string, title: row.title as string, module: (moduleOrder.get(row.module_id)?.title as string) ?? "" })),
  };
}

// ---- Quiz drafting -------------------------------------------------------

export async function draftQuizQuestionsAction(
  payload: unknown,
): Promise<{ success: true; questions: DraftQuestion[]; dropped: number; note: string } | Fail> {
  const session = await requireRole("lecturer");
  const parsed = draftRequestSchema.safeParse(payload);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const ai = service();
  if (!ai) return { error: NOT_SET_UP };
  const limited = await guard(session.user.id);
  if (limited) return limited;

  try {
    const supabase = await createClient();
    const { data: quiz } = await supabase
      .from("quizzes")
      .select("id, course_section_id, course_sections(course_id, courses(code, title))")
      .eq("id", parsed.data.quizId)
      .maybeSingle();
    if (!quiz || !(await teaches(supabase, session.user.id, quiz.course_section_id))) {
      return { error: "You can only draft questions for your own quizzes." };
    }
    const section = one(quiz.course_sections);
    const course = one(section?.courses);

    let material = parsed.data.material;
    if (parsed.data.lessonId) {
      const { data: lesson } = await supabase
        .from("lessons")
        .select("title, content, course_modules(course_id)")
        .eq("id", parsed.data.lessonId)
        .maybeSingle();
      if (!lesson || one(lesson.course_modules)?.course_id !== section?.course_id) {
        return { error: "That lesson is not part of this course." };
      }
      material = `${lesson.title}\n\n${lessonText(lesson.content)}${material ? `\n\n${material}` : ""}`;
    }
    if (material.trim().length < 80) {
      return { error: "Give the assistant at least a paragraph to work from: pick a lesson or paste your notes." };
    }

    const output = await ai.run(
      { universityId: session.universityId!, userId: session.user.id },
      {
        feature: "quiz_draft",
        system: QUIZ_DRAFT_SYSTEM,
        prompt: buildQuizDraftPrompt({
          material: material.slice(0, 60_000),
          courseTitle: course ? `${course.code} ${course.title}` : undefined,
          count: parsed.data.count,
          types: parsed.data.types,
          difficulty: parsed.data.difficulty,
        }),
        schema: modelDraftSchema,
        effort: "medium",
      },
    );
    const result = normalizeDrafts(output, parsed.data.types, parsed.data.count);
    if (result.questions.length === 0) {
      return { error: result.note || "The assistant could not write usable questions from that material. Try a longer passage." };
    }
    return { success: true, ...result };
  } catch (error) {
    return failure(error, "Could not draft questions.");
  }
}

// ---- Assignment feedback ---------------------------------------------------

export async function suggestFeedbackAction(submissionId: string): Promise<({ success: true } & FeedbackSuggestion) | Fail> {
  const session = await requireRole("lecturer");
  if (!z.string().uuid().safeParse(submissionId).success) return { error: "Unknown submission." };
  const ai = service();
  if (!ai) return { error: NOT_SET_UP };
  const limited = await guard(session.user.id);
  if (limited) return limited;

  try {
    const supabase = await createClient();
    const { data: submission } = await supabase
      .from("assignment_submissions")
      .select("id, content, file_metadata, assignments(id, title, description, total_points, rubric, course_section_id)")
      .eq("id", submissionId)
      .maybeSingle();
    const assignment = one(submission?.assignments);
    if (!submission || !assignment || !(await teaches(supabase, session.user.id, assignment.course_section_id))) {
      return { error: "You can only get feedback drafts for your own classes." };
    }
    const answer = (submission.content || "").trim();
    const attachments = ((submission.file_metadata as any[]) || []).map((file) => String(file?.name || "file"));
    if (answer.length < 20 && attachments.length === 0) {
      return { error: "There is not enough written work here to draft feedback on." };
    }
    const rubric = parseRubric(assignment.rubric);
    const totalPoints = Number(assignment.total_points || 100);

    const output = await ai.run(
      { universityId: session.universityId!, userId: session.user.id },
      {
        feature: "grading_feedback",
        system: FEEDBACK_SYSTEM,
        prompt: buildFeedbackPrompt({
          title: assignment.title,
          instructions: assignment.description || "",
          totalPoints,
          rubric,
          answer,
          attachmentNames: attachments,
        }),
        schema: modelFeedbackSchema,
        effort: "medium",
        maxTokens: 8000,
      },
    );
    return { success: true, ...normalizeFeedback(output, rubric, totalPoints) };
  } catch (error) {
    return failure(error, "Could not draft feedback.");
  }
}

// ---- Written quiz answers --------------------------------------------------

export async function suggestAnswerMarkAction(
  answerId: string,
): Promise<{ success: true; points: number; feedback: string; confidence: "low" | "medium" | "high" } | Fail> {
  const session = await requireRole("lecturer");
  if (!z.string().uuid().safeParse(answerId).success) return { error: "Unknown answer." };
  const ai = service();
  if (!ai) return { error: NOT_SET_UP };
  const limited = await guard(session.user.id);
  if (limited) return limited;

  try {
    const supabase = await createClient();
    const { data: answer } = await supabase
      .from("quiz_answers")
      .select("id, text_answer, quiz_questions(question_text, points, accepted_answers, explanation, quizzes(course_section_id))")
      .eq("id", answerId)
      .maybeSingle();
    const question = one(answer?.quiz_questions);
    const sectionId = one(question?.quizzes)?.course_section_id;
    if (!answer || !question || !sectionId || !(await teaches(supabase, session.user.id, sectionId))) {
      return { error: "You can only mark answers in your own classes." };
    }
    const maxPoints = Number(question.points || 0);
    const output = await ai.run(
      { universityId: session.universityId!, userId: session.user.id },
      {
        feature: "answer_marking",
        system: MARK_SYSTEM,
        prompt: buildMarkPrompt({
          question: question.question_text,
          maxPoints,
          acceptedAnswers: question.accepted_answers || [],
          explanation: question.explanation || "",
          answer: answer.text_answer || "",
        }),
        schema: modelMarkSchema,
        effort: "low",
        maxTokens: 2000,
      },
    );
    return { success: true, ...normalizeMark(output, maxPoints) };
  } catch (error) {
    return failure(error, "Could not suggest a mark.");
  }
}
