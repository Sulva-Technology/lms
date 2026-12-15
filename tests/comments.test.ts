import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createSupabaseStub } from './helpers/supabase-stub';
import { cleanCommentBody, CommentService, toCommentView } from '@/lib/services/comment.service';

describe('cleanCommentBody', () => {
  it('trims and normalises line endings', () => {
    expect(cleanCommentBody('  hello\r\nthere  ')).toBe('hello\nthere');
  });

  it('rejects empty and oversized comments, matching the database CHECK', () => {
    expect(cleanCommentBody('   ')).toBeNull();
    expect(cleanCommentBody('x'.repeat(4001))).toBeNull();
    expect(cleanCommentBody('x'.repeat(4000))).toHaveLength(4000);
    const sql = readFileSync('supabase/migrations/048_comments.sql', 'utf8');
    expect(sql.match(/char_length\(body\) BETWEEN 1 AND 4000/g)).toHaveLength(2);
  });
});

describe('toCommentView', () => {
  it('names the author and marks the viewer’s own comments', () => {
    const view = toCommentView(
      { id: 'c1', body: 'Hi', created_at: '2026-12-15T10:00:00Z', author_id: 'me', profiles: [{ first_name: 'Ada', last_name: 'Obi' }] },
      'me',
    );
    expect(view).toMatchObject({ authorName: 'Ada Obi', mine: true });
  });
});

describe('CommentService', () => {
  it('groups class comments by announcement in order', async () => {
    const stub = createSupabaseStub({
      announcement_comments: [
        { id: '1', announcement_id: 'a', author_id: 'x', body: 'first', created_at: '2026-01-01', deleted_at: null, profiles: { first_name: 'X' } },
        { id: '2', announcement_id: 'a', author_id: 'y', body: 'second', created_at: '2026-01-02', deleted_at: null, profiles: { first_name: 'Y' } },
        { id: '3', announcement_id: 'b', author_id: 'y', body: 'gone', created_at: '2026-01-03', deleted_at: '2026-01-04', profiles: null },
      ],
    });
    const threads = await new CommentService(stub.client).announcementThreads(['a', 'b'], 'x');
    expect(threads.a.map((c) => c.body)).toEqual(['first', 'second']);
    expect(threads.b).toBeUndefined();
  });

  it('puts the most recently active private thread first for the lecturer', async () => {
    const stub = createSupabaseStub({
      assignment_private_comments: [
        { id: '1', assignment_id: 'as', student_id: 's1', author_id: 's1', body: 'q', created_at: '2026-01-01', deleted_at: null, student: { first_name: 'One' } },
        { id: '2', assignment_id: 'as', student_id: 's2', author_id: 's2', body: 'q', created_at: '2026-01-05', deleted_at: null, student: { first_name: 'Two' } },
      ],
    });
    const threads = await new CommentService(stub.client).privateThreadsForAssignment('as', 'lecturer');
    expect(threads.map((t) => t.studentName)).toEqual(['Two', 'One']);
  });
});
