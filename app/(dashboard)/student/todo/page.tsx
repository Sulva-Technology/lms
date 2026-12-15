import { GenericList } from "@/components/academic/GenericList";
import { TodoBoard } from "@/components/student/TodoBoard";
import { requireRole } from "@/lib/auth/guards";
import { readOr } from "@/lib/safe-read";
import { WorkQueueService } from "@/lib/services/work.service";
import { createClient } from "@/lib/supabase/server";
import { ListTodo } from "lucide-react";

export default async function StudentTodoPage() {
  const session = await requireRole("student");
  // One clock for the whole render, handed to the client so it never drifts.
  const now = new Date();
  const work = await readOr(new WorkQueueService(await createClient(), now).forStudent(session.user.id), {
    assigned: [],
    missing: [],
    done: [],
  });

  return (
    <GenericList title="To-do" description="Everything due across your classes, in one place." icon={ListTodo}>
      <TodoBoard work={work} now={now.toISOString()} />
    </GenericList>
  );
}
