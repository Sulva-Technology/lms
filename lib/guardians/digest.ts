import { escapeHtml } from '@/lib/email/templates';
import { clip } from '@/lib/messaging/providers';

export interface DigestWork {
  title: string;
  courseCode: string;
  dueAt: string | null;
  acceptsLate?: boolean;
}

export interface DigestGrade {
  title: string;
  courseCode: string;
  score: number;
  max: number | null;
}

export interface DigestInput {
  guardianName: string;
  studentFirstName: string;
  schoolName: string;
  weekOf: string; // e.g. "8 Dec 2026"
  missing: DigestWork[];
  upcoming: DigestWork[];
  grades: DigestGrade[];
  unsubscribeUrl: string;
}

const day = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** One line a parent can read at a glance, also the SMS. */
export function digestHeadline(input: Pick<DigestInput, 'studentFirstName' | 'missing' | 'upcoming' | 'grades'>) {
  const parts = [
    input.missing.length ? `${plural(input.missing.length, 'piece')} of work missing` : 'nothing missing',
    `${input.upcoming.length} due this week`,
    `${plural(input.grades.length, 'new grade')}`,
  ];
  return `${input.studentFirstName}: ${parts.join(', ')}.`;
}

/**
 * The weekly summary a guardian receives. Missing work leads because it is
 * the thing a parent can help with; good news (grades) follows.
 */
export function buildGuardianDigest(input: DigestInput) {
  const headline = digestHeadline(input);
  const subject = `${input.studentFirstName}'s week at ${input.schoolName}`;

  const section = (title: string, rows: string[], empty: string, tone = '#cbd5f5') =>
    `<h2 style="margin:24px 0 8px;font-size:15px;color:#ffffff">${escapeHtml(title)}</h2>` +
    (rows.length
      ? `<ul style="margin:0;padding-left:18px;color:${tone};line-height:1.7">${rows.join('')}</ul>`
      : `<p style="margin:0;color:#94a3b8">${escapeHtml(empty)}</p>`);

  const workRow = (work: DigestWork, prefix: string) =>
    `<li><strong style="color:#ffffff">${escapeHtml(work.title)}</strong> · ${escapeHtml(work.courseCode)}${
      work.dueAt ? ` · ${prefix} ${escapeHtml(day(work.dueAt))}` : ''
    }${work.acceptsLate ? ' · still accepted' : ''}</li>`;

  const gradeRow = (grade: DigestGrade) =>
    `<li><strong style="color:#ffffff">${escapeHtml(grade.title)}</strong> · ${escapeHtml(grade.courseCode)} · ${grade.score}${
      grade.max ? ` / ${grade.max}` : ''
    }</li>`;

  const html = `
<div style="font-family:ui-sans-serif,system-ui,sans-serif;background:#020617;padding:32px;color:#e2e8f0">
  <div style="max-width:560px;margin:0 auto;background:#0f172a;border:1px solid rgba(255,255,255,0.08);border-radius:24px;padding:32px">
    <p style="margin:0 0 4px;color:#94a3b8;font-size:13px">Week of ${escapeHtml(input.weekOf)}</p>
    <h1 style="margin:0 0 12px;font-size:20px;color:#ffffff">${escapeHtml(subject)}</h1>
    <p style="margin:0;color:#cbd5f5;line-height:1.6">Hi ${escapeHtml(input.guardianName)}, ${escapeHtml(headline)}</p>
    ${section('Missing work', input.missing.map((work) => workRow(work, 'was due')), 'Everything due so far has been handed in.', '#fecaca')}
    ${section('Due in the next 7 days', input.upcoming.map((work) => workRow(work, 'due')), 'Nothing due this week.')}
    ${section('Grades returned', input.grades.map(gradeRow), 'No new grades this week.')}
    <p style="margin:28px 0 0;font-size:12px;color:#64748b;line-height:1.6">
      ${escapeHtml(input.studentFirstName)} added you to receive this summary.
      <a href="${escapeHtml(input.unsubscribeUrl)}" style="color:#94a3b8">Stop these emails</a>.
    </p>
  </div>
</div>`;

  const list = (rows: DigestWork[], prefix: string) =>
    rows.map((work) => `- ${work.title} (${work.courseCode})${work.dueAt ? `, ${prefix} ${day(work.dueAt)}` : ''}`).join('\n');
  const text = [
    `Hi ${input.guardianName}, ${headline}`,
    input.missing.length ? `\nMissing work:\n${list(input.missing, 'was due')}` : '',
    input.upcoming.length ? `\nDue in the next 7 days:\n${list(input.upcoming, 'due')}` : '',
    input.grades.length
      ? `\nGrades returned:\n${input.grades.map((g) => `- ${g.title} (${g.courseCode}): ${g.score}${g.max ? `/${g.max}` : ''}`).join('\n')}`
      : '',
    `\nStop these emails: ${input.unsubscribeUrl}`,
  ]
    .filter(Boolean)
    .join('\n');

  const sms = clip(`${input.schoolName} weekly: ${headline} Full summary sent to your email.`);
  return { subject, html, text, sms, headline };
}

/** Monday 00:00 UTC of the week `now` falls in, as YYYY-MM-DD. */
export function weekStart(now: Date) {
  const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const offset = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - offset);
  return date.toISOString().slice(0, 10);
}
