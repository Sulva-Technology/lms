import { GenericList } from "@/components/academic/GenericList";
import { AtRiskBoard } from "@/components/lecturer/AtRiskBoard";
import { EmptyState } from "@/components/ui/empty-state";
import { requireRole } from "@/lib/auth/guards";
import { readOr } from "@/lib/safe-read";
import { RiskService } from "@/lib/services/risk.service";
import { createClient } from "@/lib/supabase/server";
import { HeartPulse } from "lucide-react";

export default async function LecturerAtRiskPage() {
  const session = await requireRole("lecturer");
  const sections = await readOr(new RiskService(await createClient()).forLecturer(session.user.id), []);
  const high = sections.reduce((sum, section) => sum + section.students.filter((student) => student.assessment.level === "high").length, 0);

  return (
    <GenericList
      title="At risk"
      description={
        high
          ? `${high} student${high === 1 ? "" : "s"} need${high === 1 ? "s" : ""} a check-in. Flags come from missing work, marks, activity and attendance, and you get a summary every Monday.`
          : "Students who are slipping, from missing work, falling marks, inactivity and attendance. Students never see these labels."
      }
      icon={HeartPulse}
    >
      {sections.length === 0 ? (
        <EmptyState title="No classes yet" description="When you teach a class, students who need support show up here." />
      ) : (
        <AtRiskBoard sections={sections} />
      )}
    </GenericList>
  );
}
