import type { SupabaseLike } from '@/lib/auth/membership';

export interface CommentView {
  id: string;
  body: string;
  createdAt: string;
  authorId: string;
  authorName: string;
  authorAvatar: string | null;
  mine: boolean;
}

const one = <T>(value: T | T[] | null | undefined): T | null =>
  Array.isArray(value) ? value[0] ?? null : value ?? null;

export function toCommentView(row: any, viewerId: string): CommentView {
  const author: any = one(row.profiles);
  return {
    id: row.id,
    body: row.body,
    createdAt: row.created_at,
    authorId: row.author_id,
    authorName: author ? [author.first_name, author.last_name].filter(Boolean).join(' ') || 'Member' : 'Member',
    authorAvatar: author?.avatar_url ?? null,
    mine: row.author_id === viewerId,
  };
}

export function cleanCommentBody(value: unknown): string | null {
  const body = String(value ?? '').replace(/\r\n/g, '\n').trim();
  if (!body || body.length > 4000) return null;
  return body;
}

const AUTHOR = 'id, body, created_at, author_id, profiles!author_id(first_name, last_name, avatar_url)';

/**
 * Class comments and private assignment threads. Runs as the signed-in person,
 * so migration 048's policies decide who reads and writes what; this service
 * only shapes rows.
 */
export class CommentService {
  constructor(private supabase: SupabaseLike) {}

  async announcementThreads(announcementIds: string[], viewerId: string): Promise<Record<string, CommentView[]>> {
    const threads: Record<string, CommentView[]> = {};
    if (announcementIds.length === 0) return threads;
    const { data, error } = await this.supabase
      .from('announcement_comments')
      .select(`${AUTHOR}, announcement_id`)
      .in('announcement_id', announcementIds)
      .is('deleted_at', null)
      .order('created_at', { ascending: true });
    if (error) throw new Error(error.message);
    for (const row of data || []) {
      (threads[row.announcement_id] ||= []).push(toCommentView(row, viewerId));
    }
    return threads;
  }

  async addAnnouncementComment(input: { universityId: string; announcementId: string; authorId: string; body: string }) {
    const { data, error } = await this.supabase
      .from('announcement_comments')
      .insert({
        university_id: input.universityId,
        announcement_id: input.announcementId,
        author_id: input.authorId,
        body: input.body,
      })
      .select(AUTHOR)
      .single();
    if (error) throw new Error(error.code === '42501' ? 'You can only comment in your own classes.' : error.message);
    return toCommentView(data, input.authorId);
  }

  async removeAnnouncementComment(commentId: string) {
    const { data, error } = await this.supabase
      .from('announcement_comments')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', commentId)
      .select('id')
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw new Error('You can only remove your own comments.');
  }

  async privateThread(assignmentId: string, studentId: string, viewerId: string): Promise<CommentView[]> {
    const { data, error } = await this.supabase
      .from('assignment_private_comments')
      .select(AUTHOR)
      .eq('assignment_id', assignmentId)
      .eq('student_id', studentId)
      .is('deleted_at', null)
      .order('created_at', { ascending: true });
    if (error) throw new Error(error.message);
    return (data || []).map((row: any) => toCommentView(row, viewerId));
  }

  /** Every student's private thread on one assignment, as a lecturer sees them. */
  async privateThreadsForAssignment(assignmentId: string, viewerId: string) {
    const { data, error } = await this.supabase
      .from('assignment_private_comments')
      .select(`${AUTHOR}, student_id, student:profiles!student_id(first_name, last_name, email)`)
      .eq('assignment_id', assignmentId)
      .is('deleted_at', null)
      .order('created_at', { ascending: true });
    if (error) throw new Error(error.message);
    type Thread = { studentId: string; studentName: string; comments: CommentView[]; lastAt: string };

    const threads = new Map<string, Thread>();
    for (const row of (data || []) as any[]) {
      const student: any = one((row as any).student);
      const entry: Thread = threads.get(row.student_id) || {
        studentId: row.student_id,
        studentName: [student?.first_name, student?.last_name].filter(Boolean).join(' ') || student?.email || 'Student',
        comments: [],
        lastAt: row.created_at,
      };
      entry.comments.push(toCommentView(row, viewerId));
      entry.lastAt = row.created_at;
      threads.set(row.student_id, entry);
    }
    // Most recently active first: that is the one waiting for an answer.
    return [...threads.values()].sort((a, b) => b.lastAt.localeCompare(a.lastAt));
  }

  /** How many private messages each student has on an assignment, for the grading list. */
  async privateThreadCounts(assignmentId: string): Promise<Record<string, number>> {
    const { data, error } = await this.supabase
      .from('assignment_private_comments')
      .select('student_id')
      .eq('assignment_id', assignmentId)
      .is('deleted_at', null);
    if (error) throw new Error(error.message);
    const counts: Record<string, number> = {};
    for (const row of data || []) counts[row.student_id] = (counts[row.student_id] || 0) + 1;
    return counts;
  }

  async addPrivateComment(input: {
    universityId: string;
    assignmentId: string;
    studentId: string;
    authorId: string;
    body: string;
  }) {
    const { data, error } = await this.supabase
      .from('assignment_private_comments')
      .insert({
        university_id: input.universityId,
        assignment_id: input.assignmentId,
        student_id: input.studentId,
        author_id: input.authorId,
        body: input.body,
      })
      .select(AUTHOR)
      .single();
    if (error) throw new Error(error.code === '42501' ? 'Only this student and their lecturers can write here.' : error.message);
    return toCommentView(data, input.authorId);
  }
}
