import type { EmailBody } from './send';

export const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export const layout = (heading: string, bodyHtml: string, url: string, cta: string): string => `
<div style="font-family:ui-sans-serif,system-ui,sans-serif;background:#020617;padding:32px;color:#e2e8f0">
  <div style="max-width:560px;margin:0 auto;background:#0f172a;border:1px solid rgba(255,255,255,0.08);border-radius:24px;padding:32px">
    <h1 style="margin:0 0 16px;font-size:20px;color:#ffffff">${escapeHtml(heading)}</h1>
    ${bodyHtml}
    <a href="${escapeHtml(url)}" style="display:inline-block;margin-top:24px;background:#2563eb;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:12px;font-weight:600">${escapeHtml(cta)}</a>
  </div>
</div>`;

export function renderAssignmentDueEmail(input: {
  studentName: string;
  assignmentTitle: string;
  courseCode: string;
  dueDate: string;
  url: string;
}): EmailBody {
  const due = new Date(input.dueDate).toUTCString();
  const subject = `${input.courseCode}: "${input.assignmentTitle}" is due soon`;
  const html = layout(
    subject,
    `<p style="margin:0;color:#cbd5f5;line-height:1.6">Hi ${escapeHtml(input.studentName)}, your assignment
     <strong style="color:#ffffff">${escapeHtml(input.assignmentTitle)}</strong> for
     ${escapeHtml(input.courseCode)} is due ${escapeHtml(due)}.</p>`,
    input.url,
    'Open assignment',
  );
  const text = `Hi ${input.studentName}, "${input.assignmentTitle}" (${input.courseCode}) is due ${due}. ${input.url}`;
  return { subject, html, text };
}

export function renderGradePostedEmail(input: {
  studentName: string;
  assignmentTitle: string;
  score: number;
  totalPoints: number;
  url: string;
}): EmailBody {
  const subject = `Your grade for "${input.assignmentTitle}" is available`;
  const html = layout(
    subject,
    `<p style="margin:0;color:#cbd5f5;line-height:1.6">Hi ${escapeHtml(input.studentName)}, you scored
     <strong style="color:#ffffff">${input.score}</strong> out of ${input.totalPoints}.</p>`,
    input.url,
    'View feedback',
  );
  const text = `Hi ${input.studentName}, you scored ${input.score}/${input.totalPoints} on "${input.assignmentTitle}". ${input.url}`;
  return { subject, html, text };
}

export function renderAnnouncementEmail(input: {
  recipientName: string;
  courseCode: string;
  title: string;
  body: string;
  url: string;
}): EmailBody {
  const subject = `${input.courseCode}: ${input.title}`;
  const html = layout(
    subject,
    `<p style="margin:0;color:#cbd5f5;line-height:1.6;white-space:pre-wrap">${escapeHtml(input.body)}</p>`,
    input.url,
    'Open announcement',
  );
  const text = `${input.courseCode} — ${input.title}\n\n${input.body}\n\n${input.url}`;
  return { subject, html, text };
}

export function renderSubmissionReceivedEmail(input: {
  lecturerName: string;
  studentName: string;
  assignmentTitle: string;
  url: string;
}): EmailBody {
  const subject = `New submission: ${input.assignmentTitle}`;
  const html = layout(
    subject,
    `<p style="margin:0;color:#cbd5f5;line-height:1.6">Hi ${escapeHtml(input.lecturerName)},
     ${escapeHtml(input.studentName)} submitted work for
     <strong style="color:#ffffff">${escapeHtml(input.assignmentTitle)}</strong>.</p>`,
    input.url,
    'Grade submission',
  );
  const text = `${input.studentName} submitted work for "${input.assignmentTitle}". ${input.url}`;
  return { subject, html, text };
}

export function renderOrganisationAddedEmail(input: {
  name: string;
  organisationName: string;
  url: string;
}): EmailBody {
  const subject = `You have been added to ${input.organisationName}`;
  const html = layout(
    subject,
    `<p style="margin:0;color:#cbd5f5;line-height:1.6">Hi ${escapeHtml(input.name)}, you now have access to
     <strong style="color:#ffffff">${escapeHtml(input.organisationName)}</strong> on Sulva.
     Sign in with the password you already use — there is nothing new to set up.</p>`,
    input.url,
    `Open ${input.organisationName}`,
  );
  const text = `Hi ${input.name}, you now have access to ${input.organisationName} on Sulva. Sign in with the password you already use: ${input.url}`;
  return { subject, html, text };
}

export function renderWorkReminderEmail(input: {
  studentName: string;
  kind: 'assignment' | 'quiz';
  title: string;
  courseCode: string;
  /** e.g. "in 5 hours", or null when the work is already past due. */
  dueIn: string | null;
  url: string;
  nudgedBy?: string | null;
}): EmailBody {
  const noun = input.kind === 'quiz' ? 'quiz' : 'assignment';
  const subject = input.dueIn
    ? `${input.courseCode}: "${input.title}" is due ${input.dueIn}`
    : `${input.courseCode}: "${input.title}" is waiting for you`;
  const lead = input.nudgedBy
    ? `${escapeHtml(input.nudgedBy)} is checking in about your ${noun}`
    : `A reminder about your ${noun}`;
  const when = input.dueIn ? `It is due ${escapeHtml(input.dueIn)}.` : 'It is past due, and it is not too late to hand it in if your teacher still accepts work.';
  const html = layout(
    subject,
    `<p style="margin:0;color:#cbd5f5;line-height:1.6">Hi ${escapeHtml(input.studentName)}, ${lead}
     <strong style="color:#ffffff">${escapeHtml(input.title)}</strong> for ${escapeHtml(input.courseCode)}. ${when}</p>`,
    input.url,
    input.kind === 'quiz' ? 'Open quiz' : 'Open assignment',
  );
  const text = `Hi ${input.studentName}, ${input.nudgedBy ? `${input.nudgedBy} is checking in about` : 'a reminder about'} "${input.title}" (${input.courseCode}). ${input.dueIn ? `Due ${input.dueIn}.` : 'It is past due.'} ${input.url}`;
  return { subject, html, text };
}
