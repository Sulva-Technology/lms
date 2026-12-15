import Link from "next/link";
import { ArrowLeft, ClipboardPen } from "lucide-react";
import { GenericList } from "@/components/academic/GenericList";
import { EmptyState } from "@/components/ui/empty-state";
import { QuizReviewPanel, type ReviewItem } from "@/components/lecturer/QuizReviewPanel";
import { requireRole } from "@/lib/auth/guards";
import { aiConfigured } from "@/lib/ai/claude";
import { createClient } from "@/lib/supabase/server";

const one = (value: any) => (Array.isArray(value) ? value[0] : value);

/** Every written answer on one quiz, the ones still waiting for a mark first. */
// The assistant can take most of a minute; actions inherit this limit.
export const maxDuration = 120;

export default async function QuizReviewPage({ params }: { params: Promise<{ quizId: string }> }) {
  const { quizId } = await params;
  const session = await requireRole("lecturer");
  const supabase = await createClient();

  const { data: quiz } = await supabase.from("quizzes").select("id, title, course_section_id").eq("id", quizId).maybeSingle();
  const { data: assigned } = quiz
    ? await supabase
        .from("course_lecturers")
        .select("id")
        .eq("course_section_id", quiz.course_section_id)
        .eq("lecturer_id", session.user.id)
        .maybeSingle()
    : { data: null };

  let items: ReviewItem[] = [];
  if (quiz && assigned) {
    const { data } = await supabase
      .from("quiz_answers")
      .select(
        "id, text_answer, points_awarded, feedback, needs_review, created_at, quiz_questions!inner(question_text, question_type, points, order_index), quiz_attempts!inner(quiz_id, student_id, profiles!student_id(first_name, last_name, email))",
      )
      .eq("quiz_attempts.quiz_id", quizId)
      .in("quiz_questions.question_type", ["essay", "short_answer"]);

    items = (data || [])
      .map((row: any) => {
        const question = one(row.quiz_questions);
        const student = one(one(row.quiz_attempts)?.profiles);
        return {
          id: row.id,
          studentName: [student?.first_name, student?.last_name].filter(Boolean).join(" ") || student?.email || "Student",
          questionText: question?.question_text || "Question",
          questionType: question?.question_type,
          order: Number(question?.order_index || 0),
          maxPoints: Number(question?.points || 0),
          answer: row.text_answer || "",
          points: row.points_awarded === null ? null : Number(row.points_awarded),
          feedback: row.feedback || "",
          needsReview: Boolean(row.needs_review),
        };
      })
      .sort((a, b) => Number(b.needsReview) - Number(a.needsReview) || a.order - b.order || a.studentName.localeCompare(b.studentName));
  }

  return (
    <GenericList title={`Review — ${quiz?.title || "Quiz"}`} description="Mark written answers. Scores update as you save." icon={ClipboardPen}>
      <div className="mb-4">
        <Link href="/lecturer/quizzes" className="flex items-center gap-2 font-medium text-primary hover:text-primary">
          <ArrowLeft size={16} /> Back to quizzes
        </Link>
      </div>
      {!quiz || !assigned ? (
        <EmptyState title="Quiz unavailable" description="This quiz does not exist, or you do not teach its class." />
      ) : items.length === 0 ? (
        <EmptyState title="Nothing to mark" description="Essay and short answers will appear here once students submit." />
      ) : (
        <QuizReviewPanel items={items} aiEnabled={aiConfigured()} />
      )}
    </GenericList>
  );
}
