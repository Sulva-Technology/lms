import { randomBytes } from 'node:crypto';
import type { SupabaseLike } from '@/lib/auth/membership';
import { sendEmail } from '@/lib/email/send';
import { escapeHtml, layout } from '@/lib/email/templates';
import { normalizePhone } from '@/lib/messaging/phone';
import type { TextSender } from '@/lib/messaging/providers';
import { buildGuardianDigest, weekStart, type DigestGrade } from '@/lib/guardians/digest';
import { WorkQueueService } from '@/lib/services/work.service';
import { emailLinkOrigin } from '@/lib/tenant/url';

export class GuardianError extends Error {}

export const MAX_GUARDIANS = 4;
const token = () => randomBytes(24).toString('base64url');
const one = <T,>(value: T | T[] | null | undefined): T | null => (Array.isArray(value) ? value[0] ?? null : value ?? null);

export interface GuardianLinks {
  rootDomain: string;
  appUrl: string;
}

/**
 * Guardians receive a weekly summary of a student's work. Everything runs with
 * the service role; actions check who is asking before calling in.
 */
export class GuardianService {
  constructor(
    private admin: SupabaseLike,
    private links: GuardianLinks,
    private now: () => Date = () => new Date(),
  ) {}

  private async originFor(universityId: string) {
    const { data } = await this.admin.from('universities').select('subdomain, name').eq('id', universityId).maybeSingle();
    return {
      origin: emailLinkOrigin(data?.subdomain, this.links.rootDomain, this.links.appUrl),
      schoolName: (data?.name as string) || 'your school',
    };
  }

  private async sendInvite(guardian: { name: string; email: string; confirm_token: string; university_id: string }, studentName: string) {
    const { origin, schoolName } = await this.originFor(guardian.university_id);
    const url = `${origin}/guardian/confirm/${guardian.confirm_token}`;
    const subject = `${studentName} would like to share their weekly progress with you`;
    await sendEmail({
      to: guardian.email,
      subject,
      html: layout(
        subject,
        `<p style="margin:0;color:#cbd5f5;line-height:1.6">Hi ${escapeHtml(guardian.name)}, ${escapeHtml(studentName)} at
         ${escapeHtml(schoolName)} has asked to send you a short weekly summary: missing work, what is due, and new grades.
         Nothing is sent unless you confirm.</p>`,
        url,
        'Confirm weekly summaries',
      ),
      text: `Hi ${guardian.name}, ${studentName} at ${schoolName} would like to send you a weekly progress summary. Confirm here: ${url}. Nothing is sent unless you confirm.`,
    });
  }

  async invite(input: {
    universityId: string;
    studentId: string;
    studentName: string;
    createdBy: string;
    name: string;
    email: string;
    phone?: string | null;
    relationship?: string | null;
    defaultCountry?: string;
  }) {
    const { count } = await this.admin
      .from('guardians')
      .select('id', { count: 'exact', head: true })
      .eq('student_id', input.studentId)
      .in('status', ['pending', 'active']);
    if ((count ?? 0) >= MAX_GUARDIANS) throw new GuardianError(`You can add up to ${MAX_GUARDIANS} guardians.`);

    let phone: string | null = null;
    if (input.phone?.trim()) {
      phone = normalizePhone(input.phone, input.defaultCountry);
      if (!phone) throw new GuardianError('That phone number does not look right.');
    }

    const row = {
      university_id: input.universityId,
      student_id: input.studentId,
      name: input.name.trim(),
      email: input.email.trim().toLowerCase(),
      phone_e164: phone,
      relationship: input.relationship?.trim() || null,
      status: 'pending',
      confirm_token: token(),
      unsubscribe_token: token(),
      created_by: input.createdBy,
    };
    const { data, error } = await this.admin.from('guardians').insert(row).select('id').single();
    if (error) {
      if (error.code === '23505') throw new GuardianError('That guardian has already been invited.');
      throw new Error(error.message);
    }
    await this.sendInvite(row, input.studentName);
    return data.id as string;
  }

  async resend(guardianId: string, studentId: string, studentName: string) {
    const { data } = await this.admin
      .from('guardians')
      .select('name, email, confirm_token, university_id, status')
      .eq('id', guardianId)
      .eq('student_id', studentId)
      .maybeSingle();
    if (!data || data.status !== 'pending') throw new GuardianError('Only a waiting invitation can be sent again.');
    await this.sendInvite(data, studentName);
  }

  async remove(guardianId: string, studentId: string) {
    const { error } = await this.admin
      .from('guardians')
      .update({ status: 'revoked', revoked_at: this.now().toISOString() })
      .eq('id', guardianId)
      .eq('student_id', studentId);
    if (error) throw new Error(error.message);
  }

  /** What the guardian sees before they press a button. */
  async lookup(kind: 'confirm' | 'unsubscribe', value: string) {
    if (!/^[A-Za-z0-9_-]{20,64}$/.test(value)) return null;
    const { data } = await this.admin
      .from('guardians')
      .select('id, name, status, phone_e164, student_id, university_id, profiles!student_id(first_name, last_name)')
      .eq(kind === 'confirm' ? 'confirm_token' : 'unsubscribe_token', value)
      .maybeSingle();
    if (!data) return null;
    const student = one<any>(data.profiles);
    const { schoolName } = await this.originFor(data.university_id);
    return {
      id: data.id as string,
      name: data.name as string,
      status: data.status as 'pending' | 'active' | 'revoked',
      hasPhone: Boolean(data.phone_e164),
      studentName: [student?.first_name, student?.last_name].filter(Boolean).join(' ') || 'A student',
      schoolName,
    };
  }

  async confirm(value: string, smsOptIn: boolean) {
    const found = await this.lookup('confirm', value);
    if (!found || found.status === 'revoked') throw new GuardianError('This invitation is no longer valid.');
    await this.admin
      .from('guardians')
      .update({ status: 'active', confirmed_at: this.now().toISOString(), sms_opt_in: smsOptIn && found.hasPhone })
      .eq('id', found.id);
    return found;
  }

  async unsubscribe(value: string) {
    const found = await this.lookup('unsubscribe', value);
    if (!found) throw new GuardianError('This link is no longer valid.');
    await this.admin.from('guardians').update({ status: 'revoked', revoked_at: this.now().toISOString() }).eq('id', found.id);
    return found;
  }

  /**
   * The weekly job. Each active guardian gets one summary per week (claimed in
   * guardian_digests before sending), by email and, if they asked, by text.
   */
  async sendWeeklyDigests(sender: TextSender | null, limit = 2000) {
    const now = this.now();
    const week = weekStart(now);
    const { data: guardians, error } = await this.admin
      .from('guardians')
      .select('id, university_id, student_id, name, email, phone_e164, sms_opt_in, unsubscribe_token')
      .eq('status', 'active')
      .limit(limit);
    if (error) throw new Error(error.message);
    if (!guardians?.length) return { guardians: 0, emailed: 0, texted: 0 };

    const { data: claimed } = await this.admin
      .from('guardian_digests')
      .upsert(
        guardians.map((guardian: any) => ({ guardian_id: guardian.id, week_start: week, channels: [] })),
        { onConflict: 'guardian_id,week_start', ignoreDuplicates: true },
      )
      .select('guardian_id');
    const mine = new Set((claimed || []).map((row: any) => row.guardian_id));
    const todo = guardians.filter((guardian: any) => mine.has(guardian.id));

    const studentIds = [...new Set(todo.map((guardian: any) => guardian.student_id as string))];
    const { data: students } = studentIds.length
      ? await this.admin.from('profiles').select('id, first_name').in('id', studentIds)
      : { data: [] };
    const firstNames = new Map<string, string>((students || []).map((row: any) => [row.id, row.first_name || 'Your student']));

    const summaries = new Map<string, Awaited<ReturnType<GuardianService['studentWeek']>>>();
    const origins = new Map<string, { origin: string; schoolName: string }>();
    let emailed = 0;
    let texted = 0;

    for (const guardian of todo as any[]) {
      if (!summaries.has(guardian.student_id)) summaries.set(guardian.student_id, await this.studentWeek(guardian.student_id, now));
      if (!origins.has(guardian.university_id)) origins.set(guardian.university_id, await this.originFor(guardian.university_id));
      const summary = summaries.get(guardian.student_id)!;
      const { origin, schoolName } = origins.get(guardian.university_id)!;

      const digest = buildGuardianDigest({
        guardianName: guardian.name,
        studentFirstName: firstNames.get(guardian.student_id) ?? 'Your student',
        schoolName,
        weekOf: new Date(`${week}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }),
        ...summary,
        unsubscribeUrl: `${origin}/guardian/unsubscribe/${guardian.unsubscribe_token}`,
      });

      const channels: string[] = [];
      await sendEmail({ to: guardian.email, subject: digest.subject, html: digest.html, text: digest.text });
      channels.push('email');
      emailed += 1;

      if (sender && guardian.sms_opt_in && guardian.phone_e164) {
        try {
          await sender.send({ to: guardian.phone_e164, channel: 'sms', body: digest.sms });
          channels.push('sms');
          texted += 1;
        } catch (error) {
          console.error('[guardians] text failed', { provider: sender.name, error });
        }
      }

      await this.admin.from('guardian_digests').update({ channels }).eq('guardian_id', guardian.id).eq('week_start', week);
    }

    return { guardians: todo.length, emailed, texted };
  }

  /** Missing work, the next seven days, and grades returned in the last seven. */
  async studentWeek(studentId: string, now: Date) {
    const work = await new WorkQueueService(this.admin, now).forStudent(studentId);
    const weekAhead = now.getTime() + 7 * 86_400_000;
    const since = new Date(now.getTime() - 7 * 86_400_000).toISOString();

    const [submissions, attempts] = await Promise.all([
      this.admin
        .from('assignment_submissions')
        .select('score, graded_at, assignments(title, total_points, course_sections(courses(code)))')
        .eq('student_id', studentId)
        .eq('status', 'graded')
        .gte('graded_at', since),
      this.admin
        .from('quiz_attempts')
        .select('score, max_score, submitted_at, needs_review, quizzes(title, course_sections(courses(code)))')
        .eq('student_id', studentId)
        .eq('status', 'completed')
        .gte('submitted_at', since),
    ]);

    const code = (holder: any) => one<any>(one<any>(holder?.course_sections)?.courses)?.code || 'Class';
    const grades: DigestGrade[] = [
      ...(submissions.data || []).map((row: any) => {
        const assignment = one<any>(row.assignments);
        return { title: assignment?.title || 'Assignment', courseCode: code(assignment), score: Number(row.score), max: assignment?.total_points ?? null };
      }),
      ...(attempts.data || [])
        // A quiz still waiting for essay marking has no final grade yet.
        .filter((row: any) => !row.needs_review && row.score != null)
        .map((row: any) => {
          const quiz = one<any>(row.quizzes);
          return { title: quiz?.title || 'Quiz', courseCode: code(quiz), score: Number(row.score), max: row.max_score != null ? Number(row.max_score) : null };
        }),
    ];

    const simplify = (row: { title: string; courseCode: string; dueAt: string | null; acceptsLate: boolean }) => ({
      title: row.title,
      courseCode: row.courseCode,
      dueAt: row.dueAt,
      acceptsLate: row.acceptsLate,
    });

    return {
      missing: work.missing.map(simplify),
      upcoming: work.assigned.filter((row) => row.dueAt && new Date(row.dueAt).getTime() <= weekAhead).map(simplify),
      grades,
    };
  }
}
