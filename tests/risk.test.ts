import { afterEach, describe, expect, it } from 'vitest';
import { createSupabaseStub } from './helpers/supabase-stub';
import { assessRisk, type RiskSignals } from '@/lib/risk/score';
import { RiskAlertService, RiskService } from '@/lib/services/risk.service';
import { __setEmailSenderForTests, type EmailMessage } from '@/lib/email/send';

const NOW = new Date('2026-12-14T07:00:00Z'); // a Monday
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();
const signals = (overrides: Partial<RiskSignals>): RiskSignals => ({
  missing: 0,
  grades: [],
  lastActiveAt: daysAgo(1),
  attended: 0,
  sessions: 0,
  enrolledAt: daysAgo(60),
  ...overrides,
});

describe('risk scoring', () => {
  it('leaves a student who is keeping up alone', () => {
    expect(assessRisk(signals({ grades: [0.8, 0.75] }), NOW)).toMatchObject({ level: 'ok', points: 0, reasons: [] });
  });

  it('flags missing work, low marks and silence, with reasons a lecturer can repeat', () => {
    const result = assessRisk(signals({ missing: 3, grades: [0.3, 0.4], lastActiveAt: daysAgo(22) }), NOW);
    expect(result.level).toBe('high');
    expect(result.points).toBe(9);
    expect(result.reasons).toEqual(['3 pieces of work missing', 'averaging 35% on graded work', 'no activity for 22 days']);
  });

  it('watches a student whose marks are falling', () => {
    const result = assessRisk(signals({ grades: [0.9, 0.8, 0.6, 0.5], missing: 1 }), NOW);
    expect(result.reasons).toContain('recent marks down from 85% to 55%');
    expect(result.level).toBe('watch');
  });

  it('counts attendance only once a few classes have been taken', () => {
    expect(assessRisk(signals({ attended: 0, sessions: 2 }), NOW).points).toBe(0);
    expect(assessRisk(signals({ attended: 1, sessions: 4 }), NOW).reasons).toContain('attended 1 of 4 classes');
  });

  it('does not call a student who just joined inactive', () => {
    expect(assessRisk(signals({ lastActiveAt: null, enrolledAt: daysAgo(2) }), NOW).level).toBe('ok');
    expect(assessRisk(signals({ lastActiveAt: null, enrolledAt: daysAgo(15) }), NOW).reasons).toEqual(['not started, 15 days after joining']);
  });
});

function school() {
  return createSupabaseStub({
    universities: [{ id: 'u1', subdomain: 'unilag', name: 'University of Lagos' }],
    course_sections: [{ id: 's1', university_id: 'u1', course_id: 'c1', courses: { code: 'BIO101', title: 'Biology' } }],
    course_lecturers: [{ id: 'cl1', course_section_id: 's1', lecturer_id: 'lec' }],
    course_enrollments: [
      { course_section_id: 's1', student_id: 'ada', status: 'active', enrollment_date: daysAgo(60) },
      { course_section_id: 's1', student_id: 'ben', status: 'active', enrollment_date: daysAgo(60) },
    ],
    profiles: [
      { id: 'ada', first_name: 'Ada', last_name: 'Obi', email: 'ada@example.com' },
      { id: 'ben', first_name: 'Ben', last_name: 'Eze', email: 'ben@example.com' },
      { id: 'lec', first_name: 'Dr', last_name: 'Bello', email: 'bello@example.com', preferences: {} },
    ],
    assignments: ['a1', 'a2', 'a3'].map((id, index) => ({
      id,
      university_id: 'u1',
      course_section_id: 's1',
      title: `Essay ${index + 1}`,
      due_date: daysAgo(10 - index),
      allow_late_submissions: false,
      is_published: true,
      deleted_at: null,
      total_points: 10,
      course_sections: { courses: { code: 'BIO101' } },
    })),
    quizzes: [],
    assignment_submissions: [
      { assignment_id: 'a1', student_id: 'ben', status: 'graded', score: 8, submitted_at: daysAgo(11), graded_at: daysAgo(9) },
      { assignment_id: 'a2', student_id: 'ben', status: 'graded', score: 9, submitted_at: daysAgo(10), graded_at: daysAgo(8) },
      { assignment_id: 'a3', student_id: 'ben', status: 'submitted', score: null, submitted_at: daysAgo(2) },
    ],
    quiz_attempts: [],
    course_modules: [{ id: 'm1', course_id: 'c1' }],
    lessons: [{ id: 'les1', module_id: 'm1' }],
    lesson_progress: [{ lesson_id: 'les1', student_id: 'ada', last_accessed: daysAgo(25) }],
    attendance_sessions: [],
    attendance_records: [],
    notifications: [],
    risk_alerts: [],
  });
}

describe('class risk', () => {
  it('finds the student who has gone quiet with everything missing', async () => {
    const { client } = school();
    const [section] = await new RiskService(client, NOW).forLecturer('lec');
    expect(section.courseCode).toBe('BIO101');
    const [first, second] = section.students;
    expect(first).toMatchObject({ studentId: 'ada', name: 'Ada Obi' });
    expect(first.assessment.level).toBe('high');
    expect(first.assessment.reasons).toEqual(['3 pieces of work missing', 'no activity for 25 days']);
    expect(second).toMatchObject({ studentId: 'ben' });
    expect(second.assessment).toMatchObject({ level: 'ok', average: 0.85, daysInactive: 2 });
  });
});

describe('Monday alerts', () => {
  const emails: EmailMessage[] = [];
  afterEach(() => {
    emails.length = 0;
    __setEmailSenderForTests(null);
  });

  it('tells each lecturer once a week, with reasons and a link to the school', async () => {
    __setEmailSenderForTests({ send: async (message) => void emails.push(message) });
    const { client, tables } = school();
    const service = new RiskAlertService(client, { now: NOW, rootDomain: 'sulva.app', appUrl: 'https://sulva.app' });

    expect(await service.sendWeekly()).toEqual({ sections: 1, flagged: 1, lecturers: 1 });
    expect(tables.risk_alerts).toHaveLength(1);
    expect(tables.risk_alerts[0]).toMatchObject({ student_id: 'ada', week_start: '2026-12-14' });
    expect(tables.notifications[0]).toMatchObject({ user_id: 'lec', title: '1 student needs a check-in this week', link_url: '/lecturer/at-risk' });
    expect(emails[0].text).toContain('Ada Obi (BIO101): 3 pieces of work missing; no activity for 25 days');
    expect(emails[0].text).toContain('https://unilag.sulva.app/lecturer/at-risk');

    expect(await service.sendWeekly()).toEqual({ sections: 1, flagged: 0, lecturers: 0 });
    expect(tables.notifications).toHaveLength(1);
  });
});
