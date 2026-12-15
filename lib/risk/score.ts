/**
 * Who is slipping, and why. Deliberately simple and explainable: a lecturer
 * must be able to read the reasons and agree with them, and a student flagged
 * at-risk must be able to see exactly what to fix. No model decides this.
 *
 * Each signal adds points; 5+ is high risk, 3-4 is watch, below that is fine.
 */

export type RiskLevel = 'high' | 'watch' | 'ok';

export interface RiskSignals {
  /** Past-deadline work not handed in. */
  missing: number;
  /** Graded work as fractions of full marks, oldest first. */
  grades: number[];
  /** Last time the student did anything in the class; null if never. */
  lastActiveAt: string | null;
  /** Attendance marked present or late, out of sessions taken. */
  attended: number;
  sessions: number;
  /** When the student joined; new joiners are not "inactive". */
  enrolledAt: string | null;
}

export interface RiskAssessment {
  level: RiskLevel;
  points: number;
  reasons: string[];
  average: number | null;
  daysInactive: number | null;
}

const DAY = 86_400_000;

const mean = (values: number[]) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null);
const pct = (value: number) => `${Math.round(value * 100)}%`;

export function assessRisk(signals: RiskSignals, now: Date): RiskAssessment {
  const reasons: string[] = [];
  let points = 0;

  if (signals.missing >= 3) points += 3;
  else if (signals.missing === 2) points += 2;
  else if (signals.missing === 1) points += 1;
  if (signals.missing > 0) reasons.push(`${signals.missing} piece${signals.missing === 1 ? '' : 's'} of work missing`);

  const grades = signals.grades.filter((value) => Number.isFinite(value)).map((value) => Math.min(1, Math.max(0, value)));
  const average = mean(grades);
  if (average != null && grades.length >= 1) {
    if (average < 0.4) points += 3;
    else if (average < 0.5) points += 2;
    else if (average < 0.6) points += 1;
    if (average < 0.6) reasons.push(`averaging ${pct(average)} on graded work`);

    // A real drop, not noise: the last two average 15+ points below the rest
    // (a 25-point fall counts double).
    if (grades.length >= 4) {
      const recent = mean(grades.slice(-2))!;
      const earlier = mean(grades.slice(0, -2))!;
      if (earlier - recent >= 0.15) {
        points += earlier - recent >= 0.25 ? 2 : 1;
        reasons.push(`recent marks down from ${pct(earlier)} to ${pct(recent)}`);
      }
    }
  }

  const since = signals.lastActiveAt ?? signals.enrolledAt;
  const daysInactive = since ? Math.floor((now.getTime() - new Date(since).getTime()) / DAY) : null;
  if (daysInactive != null) {
    if (daysInactive >= 21) points += 3;
    else if (daysInactive >= 14) points += 2;
    else if (daysInactive >= 7) points += 1;
    if (daysInactive >= 7) reasons.push(signals.lastActiveAt ? `no activity for ${daysInactive} days` : `not started, ${daysInactive} days after joining`);
  }

  if (signals.sessions >= 3) {
    const rate = signals.attended / signals.sessions;
    if (rate < 0.5) points += 2;
    else if (rate < 0.75) points += 1;
    if (rate < 0.75) reasons.push(`attended ${signals.attended} of ${signals.sessions} classes`);
  }

  const level: RiskLevel = points >= 5 ? 'high' : points >= 3 ? 'watch' : 'ok';
  return { level, points, reasons, average: average == null ? null : Math.round(average * 10_000) / 10_000, daysInactive };
}

export const RISK_LABELS: Record<RiskLevel, string> = { high: 'At risk', watch: 'Watch', ok: 'On track' };

/** Sorts the most worrying first, then by name for a stable list. */
export function byRisk<T extends { assessment: RiskAssessment; name: string }>(a: T, b: T) {
  return b.assessment.points - a.assessment.points || a.name.localeCompare(b.name);
}
