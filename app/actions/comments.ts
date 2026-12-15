'use server'

import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { requireUser } from '@/lib/auth/guards';
import { rateLimit } from '@/lib/rate-limit';
import { CommentService, cleanCommentBody } from '@/lib/services/comment.service';
import { NotificationService } from '@/lib/services/notification.service';

const uuid = z.string().uuid();

async function guard(userId: string) {
  const limit = await rateLimit(`comment:${userId}`, 30, 60_000);
  return limit.success ? null : { error: 'You are commenting very fast. Wait a moment and try again.' };
}

/** Notifications are best-effort: a comment is never lost because one failed. */
async function notify(run: (service: NotificationService) => Promise<unknown>) {
  try {
    await run(new NotificationService(createAdminClient() as any));
  } catch (error) {
    console.error('Comment notification failed:', error);
  }
}

export async function addAnnouncementCommentAction(announcementId: string, rawBody: string) {
  const session = await requireUser();
  if (!uuid.safeParse(announcementId).success) return { error: 'Unknown announcement.' };
  const body = cleanCommentBody(rawBody);
  if (!body) return { error: 'Write a comment of up to 4,000 characters.' };
  if (!session.universityId) return { error: 'Open your school first.' };
  const limited = await guard(session.user.id);
  if (limited) return limited;

  const supabase = await createClient();
  try {
    const comment = await new CommentService(supabase).addAnnouncementComment({
      universityId: session.universityId,
      announcementId,
      authorId: session.user.id,
      body,
    });

    const { data: announcement } = await supabase
      .from('announcements')
      .select('author_id, title')
      .eq('id', announcementId)
      .maybeSingle();
    if (announcement && announcement.author_id !== session.user.id) {
      await notify((service) =>
        service.createNotification({
          universityId: session.universityId!,
          userId: announcement.author_id,
          title: `New comment on "${announcement.title}"`,
          message: body.slice(0, 160),
          type: 'message',
          linkUrl: '/lecturer/announcements',
        }),
      );
    }
    return { success: true, comment };
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Could not post your comment.' };
  }
}

export async function removeAnnouncementCommentAction(commentId: string) {
  await requireUser();
  if (!uuid.safeParse(commentId).success) return { error: 'Unknown comment.' };
  try {
    await new CommentService(await createClient()).removeAnnouncementComment(commentId);
    return { success: true };
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Could not remove that comment.' };
  }
}

/**
 * A private message on an assignment. A student writes into their own thread;
 * a lecturer names the student whose thread they are answering.
 */
export async function addPrivateCommentAction(assignmentId: string, studentId: string, rawBody: string) {
  const session = await requireUser();
  if (!uuid.safeParse(assignmentId).success || !uuid.safeParse(studentId).success) return { error: 'Unknown assignment.' };
  const body = cleanCommentBody(rawBody);
  if (!body) return { error: 'Write a message of up to 4,000 characters.' };
  if (!session.universityId) return { error: 'Open your school first.' };
  const limited = await guard(session.user.id);
  if (limited) return limited;

  const supabase = await createClient();
  try {
    const comment = await new CommentService(supabase).addPrivateComment({
      universityId: session.universityId,
      assignmentId,
      studentId,
      authorId: session.user.id,
      body,
    });

    const { data: assignment } = await supabase
      .from('assignments')
      .select('title, course_section_id')
      .eq('id', assignmentId)
      .maybeSingle();
    const studentWrote = studentId === session.user.id;
    if (assignment) {
      await notify(async (service) => {
        if (!studentWrote) {
          return service.createNotification({
            universityId: session.universityId!,
            userId: studentId,
            title: `Your lecturer replied about "${assignment.title}"`,
            message: body.slice(0, 160),
            type: 'assignment',
            linkUrl: `/student/assignments/${assignmentId}`,
          });
        }
        const { data: lecturers } = await createAdminClient()
          .from('course_lecturers')
          .select('lecturer_id')
          .eq('course_section_id', assignment.course_section_id);
        for (const lecturer of lecturers || []) {
          await service.createNotification({
            universityId: session.universityId!,
            userId: lecturer.lecturer_id,
            title: `Private question on "${assignment.title}"`,
            message: body.slice(0, 160),
            type: 'assignment',
            linkUrl: `/lecturer/assignments/${assignmentId}/submissions?student=${studentId}`,
          });
        }
      });
    }
    return { success: true, comment };
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Could not send your message.' };
  }
}
