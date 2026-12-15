import type { SupabaseLike } from '@/lib/auth/membership';
import { NotificationService } from '@/lib/services/notification.service';
import { enrolledBySection, loadTurnedIn, loadWork } from '@/lib/services/work.service';
import { statusFor, workKey } from '@/lib/work/queue';
import { assessRisk, byRisk, type RiskAssessment } from '@/lib/risk/score';
import { escapeHtml, layout } from '@/lib/email/templates';
import { emailLinkOrigin } from '@/lib/tenant/url';
import { weekStart } from '@/lib/guardians/digest';

/**
 * Reads the signals behind "at risk" for whole classes at once: missing work,
 * marks, activity and attendance. The scoring itself is pure (lib/risk/score)
 * so the lecturer page and the Monday alert always agree.
 */

export interface RiskStudent {
  studentId: string;
  name: string;
  email: string | null;
  assessment: RiskAssessment;
}

export interface RiskSection {
  sectionId: string;
  universityId: string;
  courseCode: string;
  courseTitle: string;
  students: RiskStudent[];
}

const one = <T,>(value: T | T[] | null | undefined): T | null => (Array.isArray(value) ? value[0] ?? null : value ?? null);
const later = (a: string | null | undefined, b: string | null | undefined) => (!a ? b ?? null : !b ? a : a > b ? a : b);

export class RiskService {
  constructor(
    private client: SupabaseLike,
    private now: Date = new Date(),
  ) {}

  async forSections(sectionIds: string[]): Promise<RiskSection[]> {
    const ids = [...new Set(sectionIds)];
    if (ids.length === 0) return [];

    const { data: sections, error: sectionError } = await this.client
      .from('course_sections')
      .select('id, university_id, course_id, courses(code, title)')
      .in('id', ids);
    if (sectionError) throw new Error(sectionError.message);

    const { data: enrollments, error: enrollError } = await this.client
      .from('course_enrollments')
      .select('course_section_id, student_id, enrollment_date')
      .in('course_section_id', ids)
      .eq('status', 'active');
    if (enrollError) throw new Error(enrollError.message);
    const studentIds: string[] = [...new Set<string>((enrollments || []).map((row: any) => row.student_id as string))];
    if (studentIds.length === 0) return (sections || []).map((section: any) => this.emptySection(section));

    const work = await loadWork(this.client, ids);
    const turnedIn = await loadTurnedIn(this.client, work, studentIds);

    // Marks, as fractions of full marks.
    const grades = new Map<string, Array<{ at: string; value: number }>>();
    const active = new Map<string, string>();
    const touch = (sectionId: string, studentId: string, at: string | null | undefined) => {
      if (!at) return;
      const key = `${sectionId}:${studentId}`;
      active.set(key, later(active.get(key), at)!);
    };
    const mark = (sectionId: string, studentId: string, at: string, value: number) => {
      const key = `${sectionId}:${studentId}`;
      grades.set(key, [...(grades.get(key) ?? []), { at, value }]);
    };

    const assignments = work.filter((item) => item.kind === 'assignment');
    const quizzes = work.filter((item) => item.kind === 'quiz');
    const sectionOf = new Map(work.map((item) => [`${item.kind}:${item.id}`, item.sectionId]));

    if (assignments.length) {
      const [{ data: totals }, { data: submissions, error }] = await Promise.all([
        this.client.from('assignments').select('id, total_points').in('id', assignments.map((item) => item.id)),
        this.client
          .from('assignment_submissions')
          .select('assignment_id, student_id, status, score, submitted_at, graded_at')
          .in('assignment_id', assignments.map((item) => item.id))
          .in('student_id', studentIds),
      ]);
      if (error) throw new Error(error.message);
      const max = new Map<string, number>((totals || []).map((row: any) => [row.id as string, Number(row.total_points || 0)]));
      for (const row of submissions || []) {
        const sectionId = sectionOf.get(`assignment:${row.assignment_id}`)!;
        touch(sectionId, row.student_id, row.submitted_at);
        const total = max.get(row.assignment_id) ?? 0;
        if (row.status === 'graded' && row.score != null && total > 0) {
          mark(sectionId, row.student_id, row.graded_at || row.submitted_at || '', Number(row.score) / total);
        }
      }
    }

    if (quizzes.length) {
      const { data: attempts, error } = await this.client
        .from('quiz_attempts')
        .select('quiz_id, student_id, status, score, max_score, needs_review, started_at, submitted_at')
        .in('quiz_id', quizzes.map((item) => item.id))
        .in('student_id', studentIds);
      if (error) throw new Error(error.message);
      for (const row of attempts || []) {
        const sectionId = sectionOf.get(`quiz:${row.quiz_id}`)!;
        touch(sectionId, row.student_id, row.submitted_at || row.started_at);
        const max = Number(row.max_score || 0);
        // A half-marked attempt would read as a low mark; wait for the lecturer.
        if (row.status === 'completed' && !row.needs_review && row.score != null && max > 0) {
          mark(sectionId, row.student_id, row.submitted_at || row.started_at || '', Number(row.score) / max);
        }
      }
    }

    // Lesson activity, by course: every section of a course shares its lessons.
    const courseSections = new Map<string, string[]>();
    for (const section of (sections || []) as any[]) {
      courseSections.set(section.course_id, [...(courseSections.get(section.course_id) ?? []), section.id]);
    }
    const { data: modules } = await this.client.from('course_modules').select('id, course_id').in('course_id', [...courseSections.keys()]);
    const moduleCourse = new Map<string, string>((modules || []).map((row: any) => [row.id as string, row.course_id as string]));
    if (moduleCourse.size) {
      const { data: lessons } = await this.client.from('lessons').select('id, module_id').in('module_id', [...moduleCourse.keys()]);
      const lessonCourse = new Map<string, string>((lessons || []).map((row: any) => [row.id as string, moduleCourse.get(row.module_id) ?? '']));
      if (lessonCourse.size) {
        const { data: progress } = await this.client
          .from('lesson_progress')
          .select('lesson_id, student_id, last_accessed')
          .in('lesson_id', [...lessonCourse.keys()])
          .in('student_id', studentIds);
        for (const row of progress || []) {
          for (const sectionId of courseSections.get(lessonCourse.get(row.lesson_id) ?? "") ?? []) touch(sectionId, row.student_id, row.last_accessed);
        }
      }
    }

    // Attendance taken in class.
    const attendance = new Map<string, { attended: number; sessions: number }>();
    const { data: sessions } = await this.client.from('attendance_sessions').select('id, course_section_id').in('course_section_id', ids);
    const sessionSection = new Map<string, string>((sessions || []).map((row: any) => [row.id as string, row.course_section_id as string]));
    const sessionsPerSection = new Map<string, number>();
    for (const sectionId of sessionSection.values()) sessionsPerSection.set(sectionId, (sessionsPerSection.get(sectionId) ?? 0) + 1);
    if (sessionSection.size) {
      const { data: records } = await this.client
        .from('attendance_records')
        .select('session_id, student_id, status')
        .in('session_id', [...sessionSection.keys()])
        .in('student_id', studentIds);
      for (const row of records || []) {
        const key = `${sessionSection.get(row.session_id)}:${row.student_id}`;
        const entry = attendance.get(key) ?? { attended: 0, sessions: 0 };
        if (row.status === 'present' || row.status === 'late' || row.status === 'excused') entry.attended += 1;
        attendance.set(key, entry);
      }
    }

    const { data: profiles } = await this.client.from('profiles').select('id, first_name, last_name, email').in('id', studentIds);
    const people = new Map<string, any>((profiles || []).map((row: any) => [row.id as string, row]));
    const enrolled = await enrolledBySection(this.client, ids);
    const joined = new Map<string, string | null>((enrollments || []).map((row: any) => [`${row.course_section_id}:${row.student_id}`, (row.enrollment_date as string) ?? null]));

    return (sections || []).map((section: any) => {
      const course = one(section.courses) as { code?: string; title?: string } | null;
      const sectionWork = work.filter((item) => item.sectionId === section.id);
      const students = (enrolled.get(section.id) ?? []).map((studentId) => {
        const key = `${section.id}:${studentId}`;
        const missing = sectionWork.filter(
          (item) => statusFor(item, turnedIn.get(workKey(item.kind, item.id, studentId)), this.now) === 'missing',
        ).length;
        const marks = (grades.get(key) ?? []).sort((a, b) => a.at.localeCompare(b.at)).map((entry) => entry.value);
        const seen = attendance.get(key);
        const profile: any = people.get(studentId);
        return {
          studentId,
          name: [profile?.first_name, profile?.last_name].filter(Boolean).join(' ') || profile?.email || 'Student',
          email: profile?.email ?? null,
          assessment: assessRisk(
            {
              missing,
              grades: marks,
              lastActiveAt: active.get(key) ?? null,
              attended: seen?.attended ?? 0,
              sessions: sessionsPerSection.get(section.id) ?? 0,
              enrolledAt: joined.get(key) ?? null,
            },
            this.now,
          ),
        };
      });
      return {
        sectionId: section.id,
        universityId: section.university_id,
        courseCode: course?.code ?? 'Course',
        courseTitle: course?.title ?? '',
        students: students.sort(byRisk),
      };
    });
  }

  private emptySection(section: any): RiskSection {
    const course = one(section.courses) as { code?: string; title?: string } | null;
    return { sectionId: section.id, universityId: section.university_id, courseCode: course?.code ?? 'Course', courseTitle: course?.title ?? '', students: [] };
  }

  /** The lecturer's own classes. */
  async forLecturer(lecturerId: string) {
    const { data, error } = await this.client.from('course_lecturers').select('course_section_id').eq('lecturer_id', lecturerId);
    if (error) throw new Error(error.message);
    return this.forSections((data || []).map((row: any) => row.course_section_id));
  }
}

/**
 * Monday morning: each lecturer hears once a week about students who became
 * high risk in their classes. The risk_alerts ledger makes a re-run a no-op,
 * and a student already flagged this week is not flagged twice.
 */
export class RiskAlertService {
  constructor(
    private admin: SupabaseLike,
    private options: { now?: Date; rootDomain: string; appUrl: string; sectionLimit?: number },
  ) {}

  async sendWeekly() {
    const now = this.options.now ?? new Date();
    const week = weekStart(now);
    const { data: sectionRows, error } = await this.admin
      .from('course_lecturers')
      .select('course_section_id, lecturer_id')
      .limit(this.options.sectionLimit ?? 2000);
    if (error) throw new Error(error.message);

    const lecturersBySection = new Map<string, string[]>();
    for (const row of sectionRows || []) {
      lecturersBySection.set(row.course_section_id, [...(lecturersBySection.get(row.course_section_id) ?? []), row.lecturer_id]);
    }
    const sections = await new RiskService(this.admin, now).forSections([...lecturersBySection.keys()]);

    const flagged = sections.flatMap((section) =>
      section.students.filter((student) => student.assessment.level === 'high').map((student) => ({ section, student })),
    );
    if (flagged.length === 0) return { sections: sections.length, flagged: 0, lecturers: 0 };

    const { data: claimed, error: claimError } = await this.admin
      .from('risk_alerts')
      .upsert(
        flagged.map(({ section, student }) => ({
          university_id: section.universityId,
          course_section_id: section.sectionId,
          student_id: student.studentId,
          week_start: week,
          points: student.assessment.points,
          reasons: student.assessment.reasons,
        })),
        { onConflict: 'course_section_id,student_id,week_start', ignoreDuplicates: true },
      )
      .select('course_section_id, student_id');
    if (claimError) throw new Error(claimError.message);
    const fresh = new Set((claimed || []).map((row: any) => `${row.course_section_id}:${row.student_id}`));

    // One message per lecturer, listing every new flag across their classes.
    const perLecturer = new Map<string, { universityId: string; lines: Array<{ code: string; name: string; reasons: string[] }> }>();
    for (const { section, student } of flagged) {
      if (!fresh.has(`${section.sectionId}:${student.studentId}`)) continue;
      for (const lecturerId of lecturersBySection.get(section.sectionId) ?? []) {
        const entry = perLecturer.get(lecturerId) ?? { universityId: section.universityId, lines: [] };
        entry.lines.push({ code: section.courseCode, name: student.name, reasons: student.assessment.reasons });
        perLecturer.set(lecturerId, entry);
      }
    }

    const universityIds = [...new Set([...perLecturer.values()].map((entry) => entry.universityId))];
    const { data: schools } = universityIds.length
      ? await this.admin.from('universities').select('id, subdomain').in('id', universityIds)
      : { data: [] as any[] };
    const origin = new Map((schools || []).map((row: any) => [row.id, emailLinkOrigin(row.subdomain, this.options.rootDomain, this.options.appUrl)]));
    const notifications = new NotificationService(this.admin as any);

    let lecturers = 0;
    for (const [lecturerId, entry] of perLecturer) {
      const count = entry.lines.length;
      const url = `${origin.get(entry.universityId) ?? this.options.appUrl}/lecturer/at-risk`;
      const subject = `${count} student${count === 1 ? '' : 's'} need${count === 1 ? 's' : ''} a check-in this week`;
      lecturers += await notifications.notifyUsers({
        universityId: entry.universityId,
        userIds: [lecturerId],
        title: subject,
        message: entry.lines.slice(0, 3).map((line) => `${line.name} (${line.code})`).join(', ') + (count > 3 ? ` and ${count - 3} more` : ''),
        type: 'course',
        linkUrl: '/lecturer/at-risk',
        email: ({ name }) => {
          const items = entry.lines
            .slice(0, 25)
            .map(
              (line) =>
                `<li style="margin:0 0 8px"><strong style="color:#ffffff">${escapeHtml(line.name)}</strong> · ${escapeHtml(line.code)}<br><span style="color:#94a3b8">${escapeHtml(line.reasons.join('; '))}</span></li>`,
            )
            .join('');
          return {
            subject,
            html: layout(
              subject,
              `<p style="margin:0 0 12px;color:#cbd5f5;line-height:1.6">Hi ${escapeHtml(name)}, these students crossed into high risk this week. A short message from you is often what turns it around.</p><ul style="padding-left:18px;color:#cbd5f5;line-height:1.5">${items}</ul>`,
              url,
              'Open At risk',
            ),
            text: `Hi ${name}, these students crossed into high risk this week:\n${entry.lines
              .map((line) => `- ${line.name} (${line.code}): ${line.reasons.join('; ')}`)
              .join('\n')}\n${url}`,
          };
        },
      });
    }
    return { sections: sections.length, flagged: fresh.size, lecturers };
  }
}
