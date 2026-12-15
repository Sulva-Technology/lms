import type { SupabaseLike } from '@/lib/auth/membership';
import { AiError, type AiFeature, type GenerateRequest, type StructuredModel } from '@/lib/ai/claude';

/**
 * Meters the assistant per school. Every call is checked against the school's
 * daily cap before it is made and recorded after it, so one busy school can
 * neither run up an unbounded bill nor starve the others.
 */
export const DEFAULT_DAILY_AI_LIMIT = 300;

export class AiService {
  constructor(
    private admin: SupabaseLike,
    private model: StructuredModel,
    private options: { now?: Date; dailyLimit?: number } = {},
  ) {}

  private get now() {
    return this.options.now ?? new Date();
  }

  async usedToday(universityId: string) {
    const start = new Date(this.now);
    start.setUTCHours(0, 0, 0, 0);
    const { count, error } = await this.admin
      .from('ai_usage')
      .select('id', { count: 'exact', head: true })
      .eq('university_id', universityId)
      .gte('created_at', start.toISOString());
    if (error) throw new Error(error.message);
    return count ?? 0;
  }

  async run<T>(context: { universityId: string; userId: string }, request: GenerateRequest<T> & { feature: AiFeature }): Promise<T> {
    const limit = this.options.dailyLimit ?? DEFAULT_DAILY_AI_LIMIT;
    if ((await this.usedToday(context.universityId)) >= limit) {
      throw new AiError(`Your school has used today's ${limit} assistant drafts. They refresh at midnight UTC.`, 'busy');
    }
    const { output, usage } = await this.model.generate(request);
    // Recording must not cost the lecturer the draft they just waited for.
    const { error } = await this.admin.from('ai_usage').insert({
      university_id: context.universityId,
      user_id: context.userId,
      feature: request.feature,
      model: usage.model,
      input_tokens: usage.inputTokens,
      output_tokens: usage.outputTokens,
      created_at: this.now.toISOString(),
    });
    if (error) console.error('[ai] could not record usage', error.message);
    return output;
  }
}
