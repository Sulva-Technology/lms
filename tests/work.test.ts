import { describe, expect, it } from 'vitest';
import { createSupabaseStub } from './helpers/supabase-stub';
import { dueIn, dueSoonTargets, nudgeReason, statusFor, workKey, type WorkItem } from '@/lib/work/queue';
import { ReminderService, WorkQueueService } from '@/lib/services/work.service';
import { cronAuthorized } from '@/lib/cron/auth';

const NOW = new Date('2026-12-15T09:00:00Z');
const hoursFromNow = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000).toISOString();

describe('work rules', () => {
  it('calls handed-in work done, future work assigned and past work missing', () => {
    expect(statusFor({ dueAt: hoursFromNow(-5) }, { at: hoursFromNow(-6) }, NOW)).toBe('done');
    expect(statusFor({ dueAt: hoursFromNow(5) }, null, NOW)).toBe('assigned');
    expect(statusFor({ dueAt: null }, null, NOW)).toBe('assigned');
    expect(statusFor({ dueAt: hoursFromNow(-1) }, null, NOW)).toBe('missing');
  });

  it('reminds only enrolled students who have not handed in, inside the window, once', () => {
    const item: WorkItem = {
      kind: 'assignment', id: 'a1', universityId: 'u1', sectionId: 's1', title: 'Essay',
      courseCode: 'ENG101', dueAt: hoursFromNow(10), acceptsLate: false,
    };
    const later = { ...item, id: 'a2', dueAt: hoursFromNow(30) };
    const targets = dueSoonTargets({
      items: [item, later],
      enrolledBySection: new Map([['s1', ['done', 'reminded', 'fresh']]]),
      turnedIn: new Set([workKey('assignment', 'a1', 'done')]),
      alreadyReminded: new Set([workKey('assignment', 'a1', 'reminded')]),
      now: NOW,
      windowHours: 24,
    });
    expect(targets.map((t) => `${t.item.id}:${t.studentId}`)).toEqual(['a1:fresh']);
  });

  it('words the deadline for people', () => {
    expect(dueIn(hoursFromNow(0.5), NOW)).toBe('in 30 minutes');
    expect(dueIn(hoursFromNow(5), NOW)).toBe('in 5 hours');
    expect(dueIn(hoursFromNow(72), NOW)).toBe('in 3 days');
    expect(nudgeReason(NOW)).toBe('nudge:2026-12-15');
  });
});

function school() {
  return createSupabaseStub({
    universities: [{ id: 'u1', subdomain: 'unilag' }],
    assignments: [
      {
        id: 'a1', university_id: 'u1', course_section_id: 's1', title: 'Essay', due_date: hoursFromNow(6),
        allow_late_submissions: true, is_published: true, deleted_at: null, course_sections: { courses: { code: 'ENG101' } },
      },
      {
        id: 'a-old', university_id: 'u1', course_section_id: 's1', title: 'Old', due_date: hoursFromNow(-30),
        allow_late_submissions: false, is_published: true, deleted_at: null, course_sections: { courses: { code: 'ENG101' } },
      },
      {
        id: 'a-draft', university_id: 'u1', course_section_id: 's1', title: 'Draft', due_date: hoursFromNow(3),
        allow_late_submissions: false, is_published: false, deleted_at: null, course_sections: { courses: { code: 'ENG101' } },
      },
    ],
    quizzes: [
      {
        id: 'q1', university_id: 'u1', course_section_id: 's1', title: 'Quiz 1', end_time: hoursFromNow(2),
        is_published: true, course_sections: { courses: { code: 'ENG101' } },
      },
    ],
    course_enrollments: [
      { course_section_id: 's1', student_id: 'stu-a', status: 'active' },
      { course_section_id: 's1', student_id: 'stu-b', status: 'active' },
      { course_section_id: 's1', student_id: 'stu-gone', status: 'dropped' },
    ],
    assignment_submissions: [
      { assignment_id: 'a1', student_id: 'stu-a', status: 'submitted', submitted_at: hoursFromNow(-1), score: null, is_late: false },
      { assignment_id: 'a-old', student_id: 'stu-b', status: 'draft', submitted_at: null, score: null, is_late: false },
    ],
    quiz_attempts: [{ quiz_id: 'q1', student_id: 'stu-b', status: 'completed', submitted_at: hoursFromNow(-2), score: 8 }],
    work_reminders: [],
    notifications: [],
    profiles: [
      { id: 'stu-a', first_name: 'Ada', last_name: 'Obi', email: 'a@example.com' },
      { id: 'stu-b', first_name: 'Bola', last_name: 'Ade', email: 'b@example.com' },
    ],
    course_lecturers: [{ course_section_id: 's1', lecturer_id: 'lec1' }],
  });
}

const options = { now: NOW, rootDomain: 'sulva.app', appUrl: 'https://sulva.app' };

describe('ReminderService.sendDueSoon', () => {
  it('nudges each student who still owes work, linking to their own school', async () => {
    const { client, inserted } = school();
    const result = await new ReminderService(client, options).sendDueSoon(24);

    expect(result).toEqual({ items: 2, sent: 2 });
    const sent = inserted.notifications.map((n) => `${n.user_id}:${n.link_url}`).sort();
    // stu-a handed in the essay; stu-b finished the quiz; the draft is unpublished.
    expect(sent).toEqual(['stu-a:/student/quizzes/q1', 'stu-b:/student/assignments/a1']);
    expect(inserted.notifications.find((n) => n.user_id === 'stu-b')?.title).toBe('Assignment due in 6 hours');
  });

  it('never sends the same reminder twice, however often it runs', async () => {
    const { client, inserted } = school();
    const service = new ReminderService(client, options);
    await service.sendDueSoon(24);
    const second = await service.sendDueSoon(24);
    expect(second.sent).toBe(0);
    expect(inserted.notifications).toHaveLength(2);
  });
});

describe('ReminderService.nudge', () => {
  const essay: WorkItem = {
    kind: 'assignment', id: 'a1', universityId: 'u1', sectionId: 's1', title: 'Essay',
    courseCode: 'ENG101', dueAt: hoursFromNow(6), acceptsLate: true,
  };

  it('skips students who handed in or are not in the class, and says who it is from', async () => {
    const { client, inserted } = school();
    const result = await new ReminderService(client, options).nudge({
      item: essay, studentIds: ['stu-a', 'stu-b', 'stu-gone'], lecturerId: 'lec1', lecturerName: 'Dr Eze',
    });
    expect(result).toEqual({ sent: 1, skipped: 2 });
    expect(inserted.notifications[0]).toMatchObject({ user_id: 'stu-b', title: 'Dr Eze is checking in' });
    expect(inserted.work_reminders[0]).toMatchObject({ reason: 'nudge:2026-12-15', sent_by: 'lec1' });
  });

  it('allows one nudge per student per day', async () => {
    const { client } = school();
    const service = new ReminderService(client, options);
    await service.nudge({ item: essay, studentIds: ['stu-b'], lecturerId: 'lec1', lecturerName: 'Dr Eze' });
    const again = await service.nudge({ item: essay, studentIds: ['stu-b'], lecturerId: 'lec1', lecturerName: 'Dr Eze' });
    expect(again.sent).toBe(0);
  });
});

describe('WorkQueueService', () => {
  it("sorts a student's work into assigned, missing and done", async () => {
    const { client } = school();
    const work = await new WorkQueueService(client, NOW).forStudent('stu-b');
    expect(work.assigned.map((row) => row.id)).toEqual(['a1']);
    // A draft is not a hand-in.
    expect(work.missing.map((row) => row.id)).toEqual(['a-old']);
    expect(work.done.map((row) => row.id)).toEqual(['q1']);
    expect(work.done[0].turnedIn?.score).toBe(8);
  });

  it('lists past-due work with the students who have not handed it in', async () => {
    const { client } = school();
    const rows = await new WorkQueueService(client, NOW).missingForLecturer('lec1');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: 'a-old', enrolled: 2, href: '/lecturer/assignments/a-old/submissions' });
    expect(rows[0].missing.map((student) => student.name)).toEqual(['Ada Obi', 'Bola Ade']);
  });
});

describe('cron lock', () => {
  it('accepts only the exact bearer secret', () => {
    const secret = 'x'.repeat(32);
    expect(cronAuthorized(`Bearer ${secret}`, secret)).toBe(true);
    expect(cronAuthorized(`Bearer ${secret}y`, secret)).toBe(false);
    expect(cronAuthorized(null, secret)).toBe(false);
  });
});
