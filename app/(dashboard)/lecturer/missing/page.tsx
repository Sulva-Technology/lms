import { GenericList } from "@/components/academic/GenericList";
import { MissingWorkBoard } from "@/components/lecturer/MissingWorkBoard";
import { EmptyState } from "@/components/ui/empty-state";
import { requireRole } from "@/lib/auth/guards";
import { readOr } from "@/lib/safe-read";
import { WorkQueueService } from "@/lib/services/work.service";
import { createClient } from "@/lib/supabase/server";
import { ClipboardX } from "lucide-react";

export default async function LecturerMissingWorkPage() {
  const session = await requireRole("lecturer");
  const now = new Date();
  const rows = await readOr(new WorkQueueService(await createClient(), now).missingForLecturer(session.user.id), []);
  const total = rows.reduce((sum, row) => sum + row.missing.length, 0);

  return (
    <GenericList
      title="Missing work"
      description={
        rows.length
          ? `${total} hand-in${total === 1 ? "" : "s"} missing across ${rows.length} piece${rows.length === 1 ? "" : "s"} of work. Each student hears at most once a day.`
          : "Past-due work that students have not handed in."
      }
      icon={ClipboardX}
    >
      {rows.length === 0 ? (
        <EmptyState title="Nothing missing" description="Every student has handed in everything that is past due." />
      ) : (
        <MissingWorkBoard rows={rows} now={now.toISOString()} />
      )}
    </GenericList>
  );
}
