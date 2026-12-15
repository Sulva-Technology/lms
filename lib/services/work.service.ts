import type { SupabaseLike } from '@/lib/auth/membership';
import { NotificationService } from '@/lib/services/notification.service';
import { renderWorkReminderEmail } from '@/lib/email/templates';
import { emailLinkOrigin } from '@/lib/tenant/url';
import type { ContactService } from '@/lib/services/contact.service';
import {
  dueIn,
  dueSoonTargets,
  nudgeReason,
  sortForStatus,
  statusFor,
  workHref,
  workKey,
  type TurnIn,
  type WorkItem,
  type WorkKind,
  type WorkStatus,
} from '@/lib/work/queue';

const one = <T,>(value: T | T[] | null | undefined): T | null => (Array.isArray(value) ? value[0] ?? null : value ?? null);
const courseCodeOf = (row: any) => one<any>(one<any>(row.course_sections)?.courses)?.code || 'Class';

const ASSIGNMENT_COLUMNS = 'id, university_id, course_section_id, title, due_date, allow_late_submissions, course_sections(courses(code))';
const QUIZ_COLUMNS = 'id, university_id, course_section_id, title, end_time, course_sections(courses(code))';

function toAssignment(row: any): WorkItem {
  return {
    kind: 'assignment',
    id: row.id,
    universityId: row.university_id,
    sectionId: row.course_section_id,
    title: row.title,
    courseCode: courseCodeOf(row),
    dueAt: row.due_date ?? null,
    acceptsLate: Boolean(row.allow_late_submissions),
  };
}

function toQuiz(row: any): WorkItem {
  return {
    kind: 'quiz',
    id: row.id,
    universityId: row.university_id,
    sectionId: row.course_section_id,
    title: row.title,
    courseCode: courseCodeOf(row),
    dueAt: row.end_time ?? null,
    acceptsLate: false,
  };
}

/** Published work in the given sections. */
export async function loadWork(client: SupabaseLike, sectionIds: string[]): Promise<WorkItem[]> {
  if (sectionIds.length === 0) return [];
  const [assignments, quizzes] = await Promise.all([
    client.from('assignments').select(ASSIGNMENT_COLUMNS).in('course_section_id', sectionIds).eq('is_published', true).is('deleted_at', null),
    client.from('quizzes').select(QUIZ_COLUMNS).in('course_section_id', sectionIds).eq('is_published', true),
  ]);
  if (assignments.error) throw new Error(assignments.error.message);
  if (quizzes.error) throw new Error(quizzes.error.message);
  return [...(assignments.data || []).map(toAssignment), ...(quizzes.data || []).map(toQuiz)];
}

/**
 * What has been handed in, keyed by workKey. A draft is not handed in; a
 * finished quiz attempt is.
 */
export async function loadTurnedIn(client: SupabaseLike, items: WorkItem[], studentIds?: string[]) {
  const turnedIn = new Map<string, TurnIn>();
  const assignmentIds = items.filter((item) => item.kind === 'assignment').map((item) => item.id);
  const quizIds = items.filter((item) => item.kind === 'quiz').map((item) => item.id);

  if (assignmentIds.length > 0) {
    let query = client
      .from('assignment_submissions')
      .select('assignment_id, student_id, status, submitted_at, score, is_late')
      .in('assignment_id', assignmentIds)
      .in('status', ['submitted', 'graded']);
    if (studentIds) query = query.in('student_id', studentIds);
    const { data, error } = await query;
    if (error) throw new Error(error.message);
    for (const row of data || []) {
      turnedIn.set(workKey('assignment', row.assignment_id, row.student_id), {
        at: row.submitted_at,
        score: row.status === 'graded' ? row.score : null,
        late: Boolean(row.is_late),
      });
    }
  }

  if (quizIds.length > 0) {
    let query = client
      .from('quiz_attempts')
      .select('quiz_id, student_id, status, submitted_at, completed_at, score')
      .in('quiz_id', quizIds)
      .eq('status', 'completed');
    if (studentIds) query = query.in('student_id', studentIds);
    const { data, error } = await query;
    if (error) throw new Error(error.message);
    for (const row of data || []) {
      turnedIn.set(workKey('quiz', row.quiz_id, row.student_id), {
        at: row.submitted_at || row.completed_at,
        score: row.score,
      });
    }
  }
  return turnedIn;
}

export async function enrolledBySection(client: SupabaseLike, sectionIds: string[]) {
  const map = new Map<string, string[]>();
  if (sectionIds.length === 0) return map;
  const { data, error } = await client
    .from('course_enrollments')
    .select('course_section_id, student_id')
    .in('course_section_id', sectionIds)
    .eq('status', 'active');
  if (error) throw new Error(error.message);
  for (const row of data || []) {
    map.set(row.course_section_id, [...(map.get(row.course_section_id) ?? []), row.student_id]);
  }
  return map;
}

export interface StudentWorkRow extends WorkItem {
  status: WorkStatus;
  href: string;
  turnedIn: TurnIn | null;
}

export interface MissingStudent {
  studentId: string;
  name: string;
  nudgedAt: string | null;
}

export interface MissingWorkRow extends WorkItem {
  href: string;
  enrolled: number;
  missing: MissingStudent[];
}

/** To-do and Missing work. Runs as the viewer, so RLS still decides what is visible. */
export class WorkQueueService {
  constructor(private client: SupabaseLike, private now: Date = new Date()) {}

  async forStudent(studentId: string): Promise<Record<WorkStatus, StudentWorkRow[]>> {
    const { data: enrollments, error } = await this.client
      .from('course_enrollments')
      .select('course_section_id')
      .eq('student_id', studentId)
      .eq('status', 'active');
    if (error) throw new Error(error.message);

    const items = await loadWork(this.client, (enrollments || []).map((row: any) => row.course_section_id));
    const turnedIn = await loadTurnedIn(this.client, items, [studentId]);
    const grouped: Record<WorkStatus, StudentWorkRow[]> = { assigned: [], missing: [], done: [] };

    for (const status of ['assigned', 'missing', 'done'] as WorkStatus[]) {
      const matching = items.filter(
        (item) => statusFor(item, turnedIn.get(workKey(item.kind, item.id, studentId)), this.now) === status,
      );
      grouped[status] = sortForStatus(matching, status).map((item) => ({
        ...item,
        status,
        href: workHref(item, 'student'),
        turnedIn: turnedIn.get(workKey(item.kind, item.id, studentId)) ?? null,
      }));
    }
    return grouped;
  }

  /** Past-due work in the lecturer's sections, with who has not handed it in. */
  async missingForLecturer(lecturerId: string): Promise<MissingWorkRow[]> {
    const { data: teaching, error } = await this.client
      .from('course_lecturers')
      .select('course_section_id')
      .eq('lecturer_id', lecturerId);
    if (error) throw new Error(error.message);

    const sectionIds: string[] = [...new Set<string>((teaching || []).map((row: any) => row.course_section_id))];
    const nowIso = this.now.toISOString();
    const items = (await loadWork(this.client, sectionIds)).filter((item) => item.dueAt && item.dueAt <= nowIso);
    if (items.length === 0) return [];

    const [enrolled, turnedIn, reminders] = await Promise.all([
      enrolledBySection(this.client, sectionIds),
      loadTurnedIn(this.client, items),
      this.client
        .from('work_reminders')
        .select('work_kind, work_id, student_id, reason, sent_at')
        .in('work_id', items.map((item) => item.id))
        .order('sent_at', { ascending: false }),
    ]);

    const lastNudge = new Map<string, string>();
    for (const row of reminders.data || []) {
      if (!String(row.reason).startsWith('nudge:')) continue;
      const key = workKey(row.work_kind, row.work_id, row.student_id);
      if (!lastNudge.has(key)) lastNudge.set(key, row.sent_at);
    }

    const studentIds = [...new Set([...enrolled.values()].flat())];
    const names = new Map<string, string>();
    if (studentIds.length > 0) {
      const { data: profiles } = await this.client.from('profiles').select('id, first_name, last_name, email').in('id', studentIds);
      for (const profile of profiles || []) {
        names.set(profile.id, [profile.first_name, profile.last_name].filter(Boolean).join(' ') || profile.email || 'Student');
      }
    }

    return sortForStatus(items, 'missing')
      .map((item) => {
        const roster = enrolled.get(item.sectionId) ?? [];
        const missing = roster
          .filter((studentId) => !turnedIn.has(workKey(item.kind, item.id, studentId)))
          .map((studentId) => ({
            studentId,
            name: names.get(studentId) ?? 'Student',
            nudgedAt: lastNudge.get(workKey(item.kind, item.id, studentId)) ?? null,
          }))
          .sort((a, b) => a.name.localeCompare(b.name));
        return { ...item, href: workHref(item, 'lecturer'), enrolled: roster.length, missing };
      })
      .filter((row) => row.missing.length > 0);
  }
}

/**
 * Sends reminders with the service role: the job runs for every school, and
 * notifications have no INSERT policy by design.
 */
export class ReminderService {
  constructor(
    private admin: SupabaseLike,
    private options: { now?: Date; rootDomain: string; appUrl: string; texts?: ContactService | null },
  ) {}

  private get now() {
    return this.options.now ?? new Date();
  }

  private async origins(universityIds: string[]) {
    const map = new Map<string, string>();
    if (universityIds.length === 0) return map;
    const { data } = await this.admin.from('universities').select('id, subdomain').in('id', universityIds);
    for (const row of data || []) map.set(row.id, emailLinkOrigin(row.subdomain, this.options.rootDomain, this.options.appUrl));
    return map;
  }

  /**
   * Claims ledger rows first and only notifies the ones this run claimed, so
   * two overlapping runs split the work instead of doubling it.
   */
  private async claim(rows: Array<{ item: WorkItem; studentId: string }>, reason: string, sentBy: string | null) {
    if (rows.length === 0) return [] as Array<{ work_kind: WorkKind; work_id: string; student_id: string }>;
    const { data, error } = await this.admin
      .from('work_reminders')
      .upsert(
        rows.map(({ item, studentId }) => ({
          university_id: item.universityId,
          work_kind: item.kind,
          work_id: item.id,
          student_id: studentId,
          reason,
          course_section_id: item.sectionId,
          sent_by: sentBy,
          sent_at: this.now.toISOString(),
        })),
        { onConflict: 'work_kind,work_id,student_id,reason', ignoreDuplicates: true },
      )
      .select('work_kind, work_id, student_id');
    if (error) throw new Error(error.message);
    return (data || []) as Array<{ work_kind: WorkKind; work_id: string; student_id: string }>;
  }

  private async deliver(
    claimed: Array<{ work_kind: WorkKind; work_id: string; student_id: string }>,
    items: WorkItem[],
    nudgedBy: string | null,
  ) {
    const notifications = new NotificationService(this.admin as any);
    const origins = await this.origins([...new Set(items.map((item) => item.universityId))]);
    let sent = 0;

    for (const item of items) {
      const studentIds = claimed.filter((row) => row.work_kind === item.kind && row.work_id === item.id).map((row) => row.student_id);
      if (studentIds.length === 0) continue;

      const future = item.dueAt && new Date(item.dueAt).getTime() > this.now.getTime();
      const when = future ? dueIn(item.dueAt!, this.now) : null;
      const href = workHref(item, 'student');
      const url = `${origins.get(item.universityId) ?? this.options.appUrl}${href}`;
      const noun = item.kind === 'quiz' ? 'Quiz' : 'Assignment';

      sent += await notifications.notifyUsers({
        universityId: item.universityId,
        userIds: studentIds,
        title: nudgedBy ? `${nudgedBy} is checking in` : `${noun} due ${when}`,
        message: when
          ? `"${item.title}" (${item.courseCode}) is due ${when}. You have not handed it in yet.`
          : `"${item.title}" (${item.courseCode}) is past due and has not been handed in.`,
        type: 'assignment',
        linkUrl: href,
        email: ({ name }) =>
          renderWorkReminderEmail({
            studentName: name,
            kind: item.kind,
            title: item.title,
            courseCode: item.courseCode,
            dueIn: when,
            url,
            nudgedBy,
          }),
      });

      // Text students who verified a number and asked for texts.
      if (this.options.texts) {
        const targets = await this.options.texts.textTargets(studentIds);
        await this.options.texts.textEach(targets, () =>
          nudgedBy
            ? `${nudgedBy}: please hand in "${item.title}" (${item.courseCode})${when ? `, due ${when}` : ''}. ${url}`
            : `Reminder: "${item.title}" (${item.courseCode}) is due ${when}. ${url}`,
        );
      }
    }
    return sent;
  }

  /** The scheduled job: everything due within the window, for every school. */
  async sendDueSoon(windowHours = 24) {
    const start = this.now.toISOString();
    const end = new Date(this.now.getTime() + windowHours * 3_600_000).toISOString();

    const [assignments, quizzes] = await Promise.all([
      this.admin.from('assignments').select(ASSIGNMENT_COLUMNS).eq('is_published', true).is('deleted_at', null).gt('due_date', start).lte('due_date', end),
      this.admin.from('quizzes').select(QUIZ_COLUMNS).eq('is_published', true).gt('end_time', start).lte('end_time', end),
    ]);
    if (assignments.error) throw new Error(assignments.error.message);
    if (quizzes.error) throw new Error(quizzes.error.message);

    const items = [...(assignments.data || []).map(toAssignment), ...(quizzes.data || []).map(toQuiz)];
    if (items.length === 0) return { items: 0, sent: 0 };

    const [enrolled, turnedIn, ledger] = await Promise.all([
      enrolledBySection(this.admin, [...new Set(items.map((item) => item.sectionId))]),
      loadTurnedIn(this.admin, items),
      this.admin
        .from('work_reminders')
        .select('work_kind, work_id, student_id')
        .in('work_id', items.map((item) => item.id))
        .eq('reason', 'due_soon'),
    ]);

    const targets = dueSoonTargets({
      items,
      enrolledBySection: enrolled,
      turnedIn: new Set(turnedIn.keys()),
      alreadyReminded: new Set((ledger.data || []).map((row: any) => workKey(row.work_kind, row.work_id, row.student_id))),
      now: this.now,
      windowHours,
    });

    const claimed = await this.claim(targets, 'due_soon', null);
    const sent = await this.deliver(claimed, items, null);
    return { items: items.length, sent };
  }

  /**
   * A lecturer's nudge about past-due or upcoming work. The caller has already
   * checked the lecturer teaches the section; this only reaches students who
   * are enrolled and have not handed the work in, once per day each.
   */
  async nudge(input: { item: WorkItem; studentIds: string[]; lecturerId: string; lecturerName: string }) {
    const enrolled = (await enrolledBySection(this.admin, [input.item.sectionId])).get(input.item.sectionId) ?? [];
    const turnedIn = await loadTurnedIn(this.admin, [input.item], input.studentIds);
    const eligible = input.studentIds.filter(
      (studentId) => enrolled.includes(studentId) && !turnedIn.has(workKey(input.item.kind, input.item.id, studentId)),
    );
    const claimed = await this.claim(
      eligible.map((studentId) => ({ item: input.item, studentId })),
      nudgeReason(this.now),
      input.lecturerId,
    );
    const sent = await this.deliver(claimed, [input.item], input.lecturerName);
    return { sent, skipped: input.studentIds.length - sent };
  }
}

/** Reads one piece of work as the caller, for actions that act on it. */
export async function loadWorkItem(client: SupabaseLike, kind: WorkKind, id: string): Promise<WorkItem | null> {
  if (kind === 'assignment') {
    const { data } = await client.from('assignments').select(ASSIGNMENT_COLUMNS).eq('id', id).is('deleted_at', null).maybeSingle();
    return data ? toAssignment(data) : null;
  }
  const { data } = await client.from('quizzes').select(QUIZ_COLUMNS).eq('id', id).maybeSingle();
  return data ? toQuiz(data) : null;
}
