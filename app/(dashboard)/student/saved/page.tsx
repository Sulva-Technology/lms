import { GenericList } from "@/components/academic/GenericList";
import { SavedLessons } from "@/components/pwa/SavedLessons";
import { requireRole } from "@/lib/auth/guards";
import { WifiOff } from "lucide-react";

export default async function SavedLessonsPage() {
  await requireRole("student");
  return (
    <GenericList
      title="Saved for offline"
      description="Lessons kept on this device. They open with no data, and are removed when you log out."
      icon={WifiOff}
    >
      <SavedLessons />
    </GenericList>
  );
}
