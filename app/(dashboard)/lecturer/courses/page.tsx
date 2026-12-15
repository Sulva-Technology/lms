import { LecturerCourseCard } from "@/components/lecturer/LecturerCourseCard";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { requireRole } from "@/lib/auth/guards";
import { CoreReadService } from "@/lib/services/core-read.service";
import { createClient } from "@/lib/supabase/server";
import { BookOpen } from "lucide-react";
import { describeDataError } from "@/lib/errors/data-error";
import { NewClassButton } from "@/components/classroom/NewClassButton";

export default async function LecturerCoursesPage() {
  const session = await requireRole("lecturer");
  const supabase = await createClient();
  const service = new CoreReadService(supabase as any);
  // The owner of a free classroom adds classes themselves; everywhere else an
  // administrator assigns them.
  const { data: org } = await supabase
    .from("universities")
    .select("kind, owner_id")
    .eq("id", session.universityId!)
    .maybeSingle();
  const ownsClassroom = org?.kind === "classroom" && org?.owner_id === session.user.id;
  let courses: any[] = [];
  let errorMessage: string | null = null;

  try {
    courses = await service.getLecturerCourses(session.user.id);
  } catch (error) {
    errorMessage = describeDataError(error, "Could not load assigned courses.");
  }

  if (errorMessage) return <ErrorState message={errorMessage} />;

  return (
    <div className="max-w-7xl mx-auto space-y-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-outfit text-3xl font-bold text-ink flex items-center gap-3">
            <BookOpen className="text-primary" /> {ownsClassroom ? "My Classes" : "My Assigned Courses"}
          </h1>
          <p className="text-ink-muted mt-2">Manage assigned courses, content, and enrolled students.</p>
        </div>
        {ownsClassroom ? <NewClassButton /> : null}
      </div>

      {courses.length === 0 ? (
        <EmptyState
          icon={<BookOpen size={28} />}
          title={ownsClassroom ? "No classes yet" : "No assigned courses"}
          description={ownsClassroom ? "Create your first class, then share its code with your students." : "Ask an admin to assign course sections to your profile."}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {courses.map((course, idx) => (
            <LecturerCourseCard key={course.id} course={course} delay={idx * 0.05} />
          ))}
        </div>
      )}
    </div>
  );
}
