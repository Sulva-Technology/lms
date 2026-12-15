import { CourseContentManager } from "@/components/lecturer/CourseContentManager";
import { ErrorState } from "@/components/ui/error-state";
import { requireRole } from "@/lib/auth/guards";
import { LearningService } from "@/lib/services/learning.service";
import { createClient } from "@/lib/supabase/server";
import { describeDataError } from "@/lib/errors/data-error";
import { ClassCodeCard } from "@/components/lecturer/ClassCodeCard";
import { getEmailLinkOrigin } from "@/lib/tenant/origin";
import { ClassPriceCard } from "@/components/lecturer/ClassPriceCard";
import { paymentsConfigured, providerName } from "@/lib/payments/providers";

export default async function LecturerCourseContentPage({ params }: { params: Promise<{ sectionId: string }> }) {
  const { sectionId } = await params;
  const session = await requireRole("lecturer");
  const supabase = await createClient();
  const service = new LearningService(supabase as any);
  let course: any;
  let section: any;
  let modules: any[] = [];

  try {
    section = await service.getSectionCourseForLecturer(sectionId, session.user.id);
    course = Array.isArray(section.courses) ? section.courses[0] : section.courses;
    modules = await service.getCourseContent(course.id, false);
  } catch (error) {
    return <ErrorState message={describeDataError(error, "Could not load course content.")} />;
  }

  // RLS returns the code only to this class's lecturers (migration 046).
  // Prices and payments are likewise visible only to this class's lecturers (migration 055).
  const [{ data: joinCode }, origin, { data: price }, { data: paid }] = await Promise.all([
    supabase.from("section_join_codes").select("code, enabled").eq("course_section_id", sectionId).maybeSingle(),
    getEmailLinkOrigin(),
    supabase.from("section_prices").select("amount_minor, currency, active").eq("course_section_id", sectionId).maybeSingle(),
    supabase.from("payments").select("amount_minor, currency").eq("course_section_id", sectionId).eq("status", "paid"),
  ]);
  const paidRows: Array<{ amount_minor: number; currency: string }> = paid || [];
  const priceCurrency = price?.currency || paidRows[0]?.currency || "NGN";
  const collectedMinor = paidRows
    .filter((row) => row.currency === priceCurrency)
    .reduce((sum, row) => sum + Number(row.amount_minor), 0);
  const provider = providerName();
  const providerLabel = provider ? provider[0].toUpperCase() + provider.slice(1) : null;

  return (
    <>
      <ClassCodeCard
        sectionId={sectionId}
        initialCode={joinCode?.code ?? null}
        initialEnabled={joinCode?.enabled ?? false}
        origin={origin}
      />
      {joinCode ? (
        <ClassPriceCard
          sectionId={sectionId}
          initialPrice={price ?? null}
          paymentsReady={paymentsConfigured()}
          providerLabel={providerLabel}
          paidCount={paidRows.length}
          collectedMinor={collectedMinor}
        />
      ) : null}
      <CourseContentManager course={{ ...course, sectionId, sectionName: section.name }} modules={modules || []} />
    </>
  );
}
