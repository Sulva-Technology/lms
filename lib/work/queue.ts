/**
 * The rules behind To-do, Missing work and due-date reminders, kept pure so
 * the student page, the lecturer page and the reminder job can never disagree
 * about what "missing" means.
 */

export type WorkKind = 'assignment' | 'quiz';
export type WorkStatus = 'assigned' | 'missing' | 'done';

export interface WorkItem {
  kind: WorkKind;
  id: string;
  universityId: string;
  sectionId: string;
  title: string;
  courseCode: string;
  /** Assignment due date, or a quiz's closing time. Null means "no deadline". */
  dueAt: string | null;
  /** Late work is still accepted after the deadline. */
  acceptsLate: boolean;
}

export interface TurnIn {
  at: string | null;
  score?: number | null;
  late?: boolean;
}

/** A work item's key in maps of turned-in work and reminders. */
export const workKey = (kind: WorkKind, id: string, studentId: string) => `${kind}:${id}:${studentId}`;

export function workHref(item: Pick<WorkItem, 'kind' | 'id'>, role: 'student' | 'lecturer') {
  if (role === 'student') return item.kind === 'assignment' ? `/student/assignments/${item.id}` : `/student/quizzes/${item.id}`;
  return item.kind === 'assignment' ? `/lecturer/assignments/${item.id}/submissions` : `/lecturer/quizzes/${item.id}/review`;
}

/**
 * Turned in wins. Otherwise work with no deadline, or a deadline still ahead,
 * is simply assigned; past the deadline it is missing.
 */
export function statusFor(item: Pick<WorkItem, 'dueAt'>, turnedIn: TurnIn | null | undefined, now: Date): WorkStatus {
  if (turnedIn) return 'done';
  if (!item.dueAt) return 'assigned';
  return new Date(item.dueAt).getTime() > now.getTime() ? 'assigned' : 'missing';
}

/** Assigned work soonest first, undated last; missing and done most recent first. */
export function sortForStatus(items: WorkItem[], status: WorkStatus) {
  const time = (item: WorkItem) => (item.dueAt ? new Date(item.dueAt).getTime() : Number.POSITIVE_INFINITY);
  return [...items].sort((a, b) => (status === 'assigned' ? time(a) - time(b) : time(b) - time(a)));
}

export interface ReminderTarget {
  item: WorkItem;
  studentId: string;
}

/**
 * Who should hear "due soon": enrolled, not yet turned in, deadline inside the
 * window, and not already reminded about this piece of work.
 */
export function dueSoonTargets(input: {
  items: WorkItem[];
  enrolledBySection: Map<string, string[]>;
  turnedIn: Set<string>;
  alreadyReminded: Set<string>;
  now: Date;
  windowHours: number;
}): ReminderTarget[] {
  const start = input.now.getTime();
  const end = start + input.windowHours * 3_600_000;
  const targets: ReminderTarget[] = [];

  for (const item of input.items) {
    if (!item.dueAt) continue;
    const due = new Date(item.dueAt).getTime();
    if (due <= start || due > end) continue;
    for (const studentId of input.enrolledBySection.get(item.sectionId) ?? []) {
      const key = workKey(item.kind, item.id, studentId);
      if (input.turnedIn.has(key) || input.alreadyReminded.has(key)) continue;
      targets.push({ item, studentId });
    }
  }
  return targets;
}

/** "in 3 hours", "in 40 minutes", "in 2 days": what a reminder says. */
export function dueIn(dueAt: string, now: Date) {
  const minutes = Math.max(0, Math.round((new Date(dueAt).getTime() - now.getTime()) / 60_000));
  if (minutes < 60) return `in ${minutes} minute${minutes === 1 ? '' : 's'}`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `in ${hours} hour${hours === 1 ? '' : 's'}`;
  const days = Math.round(hours / 24);
  return `in ${days} days`;
}

/** The ledger reason for a lecturer nudge, which allows one per student per day. */
export const nudgeReason = (now: Date) => `nudge:${now.toISOString().slice(0, 10)}`;
