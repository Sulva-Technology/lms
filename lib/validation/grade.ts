import { z } from 'zod';
import { rubricScoresSchema } from '@/lib/assessment/rubric';

export const gradeSubmissionSchema = z.object({
  score: z.number().min(0),
  feedback: z.string().optional(),
  feedbackFileUrls: z.array(z.string().url()).optional(),
  // Criterion id -> level id. When given, the server totals it and the score
  // above is ignored.
  rubricScores: rubricScoresSchema.optional(),
});
