import { StudentCourseCard } from "@/components/student/StudentCourseCard";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { requireRole } from "@/lib/auth/guards";
import { createClient } from "@/lib/supabase/server";
import { CoreReadService } from "@/lib/services/core-read.service";
import { BookOpen, Plus } from "lucide-react";
import Link from "next/link";
import { describeDataError } from "@/lib/errors/data-error";

export default async function StudentCoursesPage() {
  const session = await requireRole("student");
  const service = new CoreReadService((await createClient()) as any);
  let courses: any[] = [];
  let errorMessage: string | null = null;

  try {
    courses = await service.getStudentCourses(session.user.id);
  } catch (error) {
    errorMessage = describeDataError(error, "Could not load courses.");
  }

  if (errorMessage) return <ErrorState message={errorMessage} />;

  return (
    <div className="max-w-7xl mx-auto space-y-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-outfit text-3xl font-bold text-ink flex items-center gap-3">
            <BookOpen className="text-primary" /> My Courses
          </h1>
          <p className="text-ink-muted mt-2">Your approved enrollments and learning progress.</p>
        </div>
        <Link
          href="/join"
          className="inline-flex h-11 items-center justify-center gap-2 rounded-[10px] bg-primary px-5 text-sm font-semibold text-primary-contrast transition-colors hover:bg-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
        >
          <Plus size={16} aria-hidden /> Join a class
        </Link>
      </div>

      {courses.length === 0 ? (
        <EmptyState icon={<BookOpen size={28} />} title="No enrolled courses" description="Join with the code your teacher shared, or submit course registration and wait for approval." />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {courses.map((course, idx) => (
            <StudentCourseCard key={course.id} course={course} idx={idx} />
          ))}
        </div>
      )}
    </div>
  );
}
