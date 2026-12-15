"use server";

import { requireRole } from "@/lib/auth/guards";
import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { describeDataError } from "@/lib/errors/data-error";
import { createAdminClient } from "@/lib/supabase/admin";
import { CHOICE_TYPES, QUESTION_TYPES, scoreAttempt, type QuestionType } from "@/lib/quiz/scoring";
import { QuestionBankService } from "@/lib/services/question-bank.service";

const quizPayloadSchema = z.object({
  quizId: z.string().uuid().optional(),
  courseSectionId: z.string().uuid(),
  title: z.string().min(3, "Enter a quiz title."),
  description: z.string().optional(),
  instructions: z.string().optional(),
  timeLimitMinutes: z.coerce.number().int().min(1).max(480).optional(),
  startTime: z.string().optional(),
  endTime: z.string().optional(),
  totalPoints: z.coerce.number().min(1).max(10000).optional(),
});

const questionPayloadSchema = z.object({
  quizId: z.string().uuid(),
  questionId: z.string().uuid().optional(),
  questionText: z.string().min(3, "Enter the question text."),
  questionType: z.enum(QUESTION_TYPES).default("multiple_choice"),
  points: z.coerce.number().min(1).max(1000).default(1),
  orderIndex: z.coerce.number().int().min(0).default(0),
  options: z.array(z.object({
    id: z.string().uuid().optional(),
    optionText: z.string().min(1),
    isCorrect: z.boolean().default(false),
  })).default([]),
  acceptedAnswers: z.array(z.string().trim().min(1).max(200)).max(20).default([]),
  explanation: z.string().trim().max(2000).optional(),
  saveToBank: z.boolean().default(false),
  shareInBank: z.boolean().default(false),
  topic: z.string().trim().max(80).optional(),
}).superRefine((value, ctx) => {
  const correct = value.options.filter((option) => option.isCorrect).length;
  if (CHOICE_TYPES.includes(value.questionType as QuestionType)) {
    if (value.options.length < 2) ctx.addIssue({ code: "custom", message: "Add at least two answer options." });
    else if (correct === 0) ctx.addIssue({ code: "custom", message: "Mark the correct answer." });
    else if (value.questionType !== "multi_select" && correct > 1) {
      ctx.addIssue({ code: "custom", message: "Only one answer can be correct. Use Checkboxes for several." });
    }
  }
});

const publishQuizSchema = z.object({
  quizId: z.string().uuid(),
  isPublished: z.boolean(),
});

const deleteQuestionSchema = z.object({
  questionId: z.string().uuid(),
});

const submitQuizAttemptSchema = z.object({
  quizId: z.string().uuid(),
  answers: z.record(
    z.string().uuid(),
    z.union([z.string().max(10_000), z.array(z.string().uuid()).max(50)]),
  ),
});

const markAnswerSchema = z.object({
  answerId: z.string().uuid(),
  points: z.coerce.number().min(0).max(1000),
  feedback: z.string().trim().max(4000).optional(),
});

async function assertLecturerOwnsSection(supabase: Awaited<ReturnType<typeof createClient>>, lecturerId: string, sectionId: string) {
  const { data, error } = await supabase
    .from("course_lecturers")
    .select("id")
    .eq("lecturer_id", lecturerId)
    .eq("course_section_id", sectionId)
    .maybeSingle();

  if (error) throw error;
  if (!data) throw new Error("You can only manage quizzes for assigned course sections.");
}

async function assertLecturerOwnsQuiz(supabase: Awaited<ReturnType<typeof createClient>>, lecturerId: string, quizId: string) {
  const { data: quiz, error } = await supabase
    .from("quizzes")
    .select("id, course_section_id")
    .eq("id", quizId)
    .single();

  if (error) throw error;
  await assertLecturerOwnsSection(supabase, lecturerId, quiz.course_section_id);
  return quiz;
}

export async function upsertQuizAction(payload: unknown) {
  const supabase = await createClient();
  const session = await requireRole("lecturer");
  const parsed = quizPayloadSchema.safeParse(payload);
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  try {
    await assertLecturerOwnsSection(supabase, session.user.id, parsed.data.courseSectionId);

    const row = {
      university_id: session.universityId,
      course_section_id: parsed.data.courseSectionId,
      title: parsed.data.title,
      description: parsed.data.description || null,
      instructions: parsed.data.instructions || null,
      time_limit_minutes: parsed.data.timeLimitMinutes || null,
      start_time: parsed.data.startTime || null,
      end_time: parsed.data.endTime || null,
      total_points: parsed.data.totalPoints || 100,
    };

    const result = parsed.data.quizId
      ? await supabase.from("quizzes").update(row).eq("id", parsed.data.quizId).select("id").single()
      : await supabase.from("quizzes").insert(row).select("id").single();

    if (result.error) throw result.error;
    revalidatePath("/lecturer/quizzes");
    return { success: true, quizId: result.data.id };
  } catch (error) {
    return { error: describeDataError(error, "Could not save quiz.") };
  }
}

export async function upsertQuizQuestionAction(payload: unknown) {
  const supabase = await createClient();
  const session = await requireRole("lecturer");
  const parsed = questionPayloadSchema.safeParse(payload);
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  try {
    const quiz = await assertLecturerOwnsQuiz(supabase, session.user.id, parsed.data.quizId);
    const questionRow = {
      university_id: session.universityId,
      quiz_id: parsed.data.quizId,
      question_text: parsed.data.questionText,
      question_type: parsed.data.questionType,
      points: parsed.data.points,
      order_index: parsed.data.orderIndex,
      accepted_answers: parsed.data.questionType === "short_answer" ? parsed.data.acceptedAnswers : [],
      explanation: parsed.data.explanation || null,
    };

    const questionResult = parsed.data.questionId
      ? await supabase.from("quiz_questions").update(questionRow).eq("id", parsed.data.questionId).select("id").single()
      : await supabase.from("quiz_questions").insert(questionRow).select("id").single();

    if (questionResult.error) throw questionResult.error;
    const questionId = questionResult.data.id;

    await supabase.from("quiz_options").delete().eq("question_id", questionId);
    if (CHOICE_TYPES.includes(parsed.data.questionType as QuestionType)) {
      const { error: optionsError } = await supabase.from("quiz_options").insert(parsed.data.options.map((option) => ({
        university_id: session.universityId,
        question_id: questionId,
        option_text: option.optionText,
        is_correct: option.isCorrect,
      })));
      if (optionsError) throw optionsError;
    }
    await supabase.from("quizzes").update({ total_points: parsed.data.points }).eq("id", quiz.id).is("total_points", null);

    // Banking is a convenience: the question is saved either way.
    let bankError: string | undefined;
    if (parsed.data.saveToBank) {
      try {
        await new QuestionBankService(supabase).save(session.universityId!, session.user.id, {
          ...parsed.data,
          shared: parsed.data.shareInBank,
        });
      } catch (error) {
        bankError = error instanceof Error ? error.message : "Could not add it to your question bank.";
      }
    }
    revalidatePath("/lecturer/quizzes");
    return { success: true, questionId, bankError };
  } catch (error) {
    return { error: describeDataError(error, "Could not save question.") };
  }
}

export async function deleteQuizQuestionAction(payload: unknown) {
  const supabase = await createClient();
  const session = await requireRole("lecturer");
  const parsed = deleteQuestionSchema.safeParse(payload);
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const { data: question, error: questionError } = await supabase
    .from("quiz_questions")
    .select("quiz_id")
    .eq("id", parsed.data.questionId)
    .single();

  if (questionError) return { error: questionError.message };

  try {
    await assertLecturerOwnsQuiz(supabase, session.user.id, question.quiz_id);
    const { error } = await supabase.from("quiz_questions").delete().eq("id", parsed.data.questionId);
    if (error) throw error;
    revalidatePath("/lecturer/quizzes");
    return { success: true };
  } catch (error) {
    return { error: describeDataError(error, "Could not delete question.") };
  }
}

export async function publishQuizAction(payload: unknown) {
  const supabase = await createClient();
  const session = await requireRole("lecturer");
  const parsed = publishQuizSchema.safeParse(payload);
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  try {
    await assertLecturerOwnsQuiz(supabase, session.user.id, parsed.data.quizId);
    const { error } = await supabase
      .from("quizzes")
      .update({
        is_published: parsed.data.isPublished,
        published_at: parsed.data.isPublished ? new Date().toISOString() : null,
      })
      .eq("id", parsed.data.quizId);

    if (error) throw error;
    revalidatePath("/lecturer/quizzes");
    revalidatePath("/student/quizzes");
    return { success: true };
  } catch (error) {
    return { error: describeDataError(error, "Could not update publish status.") };
  }
}

/**
 * Takes a student's answers and marks them. Everything after the eligibility
 * checks runs on the service role: since migration 049 a student can neither
 * read the answer key nor write an attempt, which is what keeps the score
 * honest.
 */
export async function submitQuizAttemptAction(payload: unknown) {
  const supabase = await createClient();
  const session = await requireRole("student");
  const parsed = submitQuizAttemptSchema.safeParse(payload);
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const { data: quiz, error: quizError } = await supabase
    .from("quizzes")
    .select("id, university_id, course_section_id, is_published, start_time, end_time")
    .eq("id", parsed.data.quizId)
    .single();

  if (quizError) return { error: quizError.message };
  if (!quiz.is_published) return { error: "This quiz is not open yet." };
  const now = Date.now();
  if (quiz.start_time && new Date(quiz.start_time).getTime() > now) return { error: "This quiz is not open yet." };
  // A minute of grace covers the submit click that lands as the window closes.
  if (quiz.end_time && new Date(quiz.end_time).getTime() + 60_000 < now) return { error: "This quiz has closed." };

  const { data: enrollment } = await supabase
    .from("course_enrollments")
    .select("id")
    .eq("course_section_id", quiz.course_section_id)
    .eq("student_id", session.user.id)
    .eq("status", "active")
    .maybeSingle();

  if (!enrollment) return { error: "You are not enrolled in this course section." };

  const admin = createAdminClient();
  const { data: existingAttempt } = await admin
    .from("quiz_attempts")
    .select("id")
    .eq("quiz_id", quiz.id)
    .eq("student_id", session.user.id)
    .in("status", ["completed", "started"])
    .maybeSingle();

  if (existingAttempt) return { error: "You have already started or submitted this quiz." };

  const { data: questions, error: keyError } = await admin
    .from("quiz_questions")
    .select("id, question_type, points, accepted_answers, quiz_options(id, is_correct)")
    .eq("quiz_id", quiz.id);
  if (keyError) return { error: keyError.message };

  const result = scoreAttempt(questions || [], parsed.data.answers);
  const stamp = new Date().toISOString();

  const { data: attempt, error: attemptError } = await admin.from("quiz_attempts").insert({
    university_id: quiz.university_id,
    quiz_id: quiz.id,
    student_id: session.user.id,
    status: "completed",
    submitted_at: stamp,
    completed_at: stamp,
    max_score: result.maxScore,
    score: result.score,
    percentage: result.percentage,
    needs_review: result.needsReview,
  }).select("id").single();

  if (attemptError) {
    // The unique attempt index turns a double submit into a clear message.
    if (attemptError.code === "23505") return { error: "You have already submitted this quiz." };
    return { error: attemptError.message };
  }

  if (result.answers.length) {
    const { error } = await admin.from("quiz_answers").insert(result.answers.map((answer) => ({
      university_id: quiz.university_id,
      attempt_id: attempt.id,
      question_id: answer.questionId,
      selected_option_id: answer.selectedOptionId,
      selected_option_ids: answer.selectedOptionIds,
      text_answer: answer.textAnswer,
      points_awarded: answer.pointsAwarded,
      needs_review: answer.needsReview,
    })));
    if (error) {
      await admin.from("quiz_attempts").delete().eq("id", attempt.id);
      return { error: error.message };
    }
  }

  revalidatePath("/student/quizzes");
  revalidatePath(`/student/quizzes/${quiz.id}`);
  return {
    success: true,
    score: result.score,
    maxScore: result.maxScore,
    percentage: result.percentage,
    needsReview: result.needsReview,
  };
}

/**
 * A lecturer marks an essay or unkeyed short answer. Runs as the lecturer:
 * migration 049 lets only the class's lecturers update answers and attempts.
 * The attempt's total is recomputed from its answers, never adjusted by a
 * delta, so marking twice cannot double count.
 */
export async function markQuizAnswerAction(payload: unknown) {
  const supabase = await createClient();
  await requireRole("lecturer");
  const parsed = markAnswerSchema.safeParse(payload);
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const { data: answer, error: answerError } = await supabase
    .from("quiz_answers")
    .select("id, attempt_id, quiz_questions(points)")
    .eq("id", parsed.data.answerId)
    .maybeSingle();
  if (answerError) return { error: answerError.message };
  if (!answer) return { error: "You can only mark answers in your own classes." };

  const question: any = Array.isArray(answer.quiz_questions) ? answer.quiz_questions[0] : answer.quiz_questions;
  const max = Number(question?.points || 0);
  if (parsed.data.points > max) return { error: `This question is worth at most ${max} points.` };

  const { data: updated, error: updateError } = await supabase
    .from("quiz_answers")
    .update({ points_awarded: parsed.data.points, feedback: parsed.data.feedback || null, needs_review: false })
    .eq("id", answer.id)
    .select("id")
    .maybeSingle();
  if (updateError) return { error: updateError.message };
  if (!updated) return { error: "You can only mark answers in your own classes." };

  const { data: answers, error: totalError } = await supabase
    .from("quiz_answers")
    .select("points_awarded, needs_review")
    .eq("attempt_id", answer.attempt_id);
  if (totalError) return { error: totalError.message };

  const { data: attempt } = await supabase.from("quiz_attempts").select("max_score").eq("id", answer.attempt_id).maybeSingle();
  const score = (answers || []).reduce((sum: number, row: any) => sum + Number(row.points_awarded || 0), 0);
  const maxScore = Number(attempt?.max_score || 0);
  const { error } = await supabase
    .from("quiz_attempts")
    .update({
      score,
      percentage: maxScore ? Math.round((score / maxScore) * 100) : 0,
      needs_review: (answers || []).some((row: any) => row.needs_review),
    })
    .eq("id", answer.attempt_id);
  if (error) return { error: error.message };

  revalidatePath("/lecturer/quizzes");
  return { success: true, score };
}

const bankSearchSchema = z.object({ search: z.string().max(100).optional() });

export async function listQuestionBankAction(payload: unknown) {
  const session = await requireRole("lecturer");
  const parsed = bankSearchSchema.safeParse(payload ?? {});
  if (!parsed.success) return { error: "Invalid search." };
  try {
    const entries = await new QuestionBankService(await createClient()).list(session.user.id, parsed.data.search);
    return { success: true, entries };
  } catch (error) {
    return { error: describeDataError(error, "Could not load your question bank.") };
  }
}

const addFromBankSchema = z.object({
  quizId: z.string().uuid(),
  bankIds: z.array(z.string().uuid()).min(1, "Choose at least one question.").max(100),
});

export async function addBankQuestionsToQuizAction(payload: unknown) {
  const supabase = await createClient();
  const session = await requireRole("lecturer");
  const parsed = addFromBankSchema.safeParse(payload);
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  try {
    await assertLecturerOwnsQuiz(supabase, session.user.id, parsed.data.quizId);
    const { count } = await supabase
      .from("quiz_questions")
      .select("id", { count: "exact", head: true })
      .eq("quiz_id", parsed.data.quizId);
    const added = await new QuestionBankService(supabase).addToQuiz({
      universityId: session.universityId!,
      quizId: parsed.data.quizId,
      bankIds: parsed.data.bankIds,
      viewerId: session.user.id,
      startIndex: count || 0,
    });
    revalidatePath("/lecturer/quizzes");
    return { success: true, added };
  } catch (error) {
    return { error: describeDataError(error, "Could not add those questions.") };
  }
}
