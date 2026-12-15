import { z } from 'zod';
import { rubricSchema } from '@/lib/assessment/rubric';

export const createAssignmentSchema = z.object({
  courseSectionId: z.string().uuid(),
  title: z.string().min(2),
  description: z.string().optional(),
  dueDate: z.string().datetime(),
  totalPoints: z.number().int().min(0),
  isPublished: z.boolean().default(false),
  allowLateSubmissions: z.boolean().default(false),
  maxResubmissions: z.number().int().min(1).default(1),
  // null clears a rubric; absent leaves it alone.
  rubric: rubricSchema.nullable().optional(),
});

export const updateAssignmentSchema = createAssignmentSchema.partial();
