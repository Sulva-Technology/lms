import { SubmissionGradingPanel, type SubmissionRow } from "@/components/lecturer/SubmissionGradingPanel";
import { GenericList } from "@/components/academic/GenericList";
import { EmptyState } from "@/components/ui/empty-state";
import { requireRole } from "@/lib/auth/guards";
import { aiConfigured } from "@/lib/ai/claude";
import { readOr } from "@/lib/safe-read";
import { createClient } from "@/lib/supabase/server";
import { ArrowLeft, ClipboardCheck } from "lucide-react";
import Link from "next/link";
import { CommentThread } from "@/components/comments/CommentThread";
import { CommentService } from "@/lib/services/comment.service";
import { parseRubric } from "@/lib/assessment/rubric";

// The assistant can take most of a minute; actions inherit this limit.
export const maxDuration = 120;

export default async function LecturerSubmissionsPage({
  params,
  searchParams,
}: {
  params: Promise<{ assignmentId: string }>;
  searchParams: Promise<{ student?: string }>;
}) {
  const { assignmentId } = await params;
  const { student: focusStudent } = await searchParams;
  const session = await requireRole("lecturer");
  const supabase = await createClient();

  const { data: assignment } = await supabase
    .from("assignments")
    .select("id,title,total_points,course_section_id,rubric")
    .eq("id", assignmentId)
    .maybeSingle();

  const { data: assigned } = assignment
    ? await supabase
        .from("course_lecturers")
        .select("id")
        .eq("course_section_id", assignment.course_section_id)
        .eq("lecturer_id", session.user.id)
        .maybeSingle()
    : { data: null };

  const rawSubmissions = assigned
    ? await readOr(
        supabase
          .from("assignment_submissions")
          .select(
            "id,student_id,content,file_metadata,status,score,feedback,rubric_scores,is_late,submitted_at,profiles(first_name,last_name,email)",
          )
          .eq("assignment_id", assignmentId)
          .order("submitted_at", { ascending: false })
          .then(({ data }: { data: any[] | null }) => data || []) as Promise<any[]>,
        [] as any[],
      )
    : [];

  const submissions: SubmissionRow[] = rawSubmissions.map((row: any) => {
    const profile = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles;
    return {
      ...row,
      student_name:
        [profile?.first_name, profile?.last_name].filter(Boolean).join(" ") || profile?.email || "Student",
    };
  });

  const threads = assigned
    ? await readOr(new CommentService(supabase).privateThreadsForAssignment(assignmentId, session.user.id), [])
    : [];
  // A notification links to one student's thread; show it first.
  threads.sort((a, b) => Number(b.studentId === focusStudent) - Number(a.studentId === focusStudent));

  return (
    <GenericList title={`Submissions — ${assignment?.title || "Assignment"}`} icon={ClipboardCheck}>
      <div className="mb-4">
        <Link
          href="/lecturer/assignments"
          className="flex items-center gap-2 font-medium text-primary hover:text-primary"
        >
          <ArrowLeft size={16} /> Back to Assignments
        </Link>
      </div>

      {!assignment || !assigned ? (
        <EmptyState
          title="Assignment unavailable"
          description="This assignment does not exist, or you are not assigned to its course section."
        />
      ) : submissions.length === 0 ? (
        <EmptyState title="No submissions yet" description="Student submissions will appear here as they arrive." />
      ) : (
        <SubmissionGradingPanel
          aiEnabled={aiConfigured()}
          assignment={{ id: assignment.id, title: assignment.title, totalPoints: assignment.total_points, rubric: parseRubric(assignment.rubric) }}
          submissions={submissions}
        />
      )}

      {assigned && threads.length > 0 ? (
        <section className="mt-8 space-y-4" aria-labelledby="private-questions">
          <h2 id="private-questions" className="font-outfit text-xl font-semibold text-ink">
            Private questions <span className="text-ink-subtle">({threads.length})</span>
          </h2>
          {threads.map((thread) => (
            <div
              key={thread.studentId}
              id={`thread-${thread.studentId}`}
              className={`panel rounded-card p-5 ${thread.studentId === focusStudent ? "ring-2 ring-primary/30" : ""}`}
            >
              <p className="font-semibold text-ink">{thread.studentName}</p>
              <CommentThread
                target={{ kind: "private", assignmentId, studentId: thread.studentId }}
                initialComments={thread.comments}
              />
            </div>
          ))}
        </section>
      ) : null}
    </GenericList>
  );
}
