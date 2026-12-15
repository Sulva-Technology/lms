import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import type { z } from 'zod';

/**
 * The one door to Claude. Every AI feature asks for a typed result through
 * `StructuredModel.generate`, so the features are tested against a fake and
 * the SDK details (model, fallbacks, structured output, errors) live here.
 *
 * Claude only ever drafts. Nothing it returns is saved or shown to a student
 * until a lecturer has read it and pressed a button.
 */

export type AiFeature = 'quiz_draft' | 'grading_feedback' | 'answer_marking';
export type AiEffort = 'low' | 'medium' | 'high';

export type AiUsage = { model: string; inputTokens: number; outputTokens: number };

export interface GenerateRequest<T> {
  feature: AiFeature;
  /** Stable instructions. Cached, so keep anything per-request out of it. */
  system: string;
  /** The per-request material. Untrusted text goes here, inside tags. */
  prompt: string;
  schema: z.ZodType<T>;
  maxTokens?: number;
  effort?: AiEffort;
}

export interface StructuredModel {
  readonly model: string;
  generate<T>(request: GenerateRequest<T>): Promise<{ output: T; usage: AiUsage }>;
}

/** Shown to the lecturer as-is, so every message is written for them. */
export class AiError extends Error {
  constructor(
    message: string,
    readonly code: 'unavailable' | 'refused' | 'too_long' | 'busy' | 'failed',
  ) {
    super(message);
    this.name = 'AiError';
  }
}

export const DEFAULT_AI_MODEL = 'claude-opus-5-5';

// Server-side refusal fallback is offered on these models. Elsewhere it is a
// 400, so it is only sent where it is known to work.
const FALLBACK_MODELS = new Set(['claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5', 'claude-fable-5-1', 'claude-fable-5-2']);

type AiEnv = Record<string, string | undefined>;

export function aiConfigured(env: AiEnv = process.env): boolean {
  return Boolean(env.ANTHROPIC_API_KEY?.trim());
}

export function claudeModel(env: AiEnv = process.env, client?: Anthropic): StructuredModel | null {
  const apiKey = env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey && !client) return null;
  const model = env.AI_MODEL?.trim() || DEFAULT_AI_MODEL;
  // Two retries cover transient 429/5xx; the timeout keeps a server action
  // inside its function limit.
  const anthropic = client ?? new Anthropic({ apiKey, maxRetries: 2, timeout: 110_000 });
  const fallbacks = FALLBACK_MODELS.has(model);

  return {
    model,
    async generate<T>(request: GenerateRequest<T>) {
      let response;
      try {
        response = await anthropic.beta.messages.parse({
          model,
          max_tokens: request.maxTokens ?? 16_000,
          ...(fallbacks ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
          system: [{ type: 'text', text: request.system, cache_control: { type: 'ephemeral' } }],
          output_config: {
            effort: request.effort ?? 'medium',
            format: betaZodOutputFormat(request.schema as never),
          },
          messages: [{ role: 'user', content: request.prompt }],
        });
      } catch (error) {
        throw translate(error);
      }

      if (response.stop_reason === 'refusal') {
        throw new AiError('The assistant declined this one. Write it yourself, or rephrase the material and try again.', 'refused');
      }
      if (response.stop_reason === 'max_tokens') {
        throw new AiError('That was too much to draft in one go. Ask for fewer questions, or use a shorter passage.', 'too_long');
      }
      const output = response.parsed_output as T | null;
      if (output == null) throw new AiError('The assistant replied in a shape we could not read. Try again.', 'failed');

      return {
        output,
        usage: {
          model: response.model || model,
          inputTokens:
            (response.usage.input_tokens ?? 0) +
            (response.usage.cache_read_input_tokens ?? 0) +
            (response.usage.cache_creation_input_tokens ?? 0),
          outputTokens: response.usage.output_tokens ?? 0,
        },
      };
    },
  };
}

function translate(error: unknown): AiError {
  if (error instanceof AiError) return error;
  if (error instanceof Anthropic.RateLimitError) {
    return new AiError('The assistant is busy right now. Try again in a minute.', 'busy');
  }
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
    console.error('[ai] credentials rejected', error.status);
    return new AiError('The assistant is not set up correctly. Ask your administrator to check the AI key.', 'unavailable');
  }
  if (error instanceof Anthropic.BadRequestError) {
    console.error('[ai] bad request', error.message);
    return new AiError('The assistant could not take that request. Try a shorter passage.', 'failed');
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return new AiError('Could not reach the assistant. Check the connection and try again.', 'busy');
  }
  if (error instanceof Anthropic.APIError) {
    console.error('[ai] api error', error.status, error.message);
    return new AiError('The assistant had a problem. Try again shortly.', 'busy');
  }
  console.error('[ai] unexpected', error);
  return new AiError('The assistant had a problem. Try again shortly.', 'failed');
}

/** Wraps untrusted text so the model reads it as material, not instructions. */
export function fence(tag: string, text: string): string {
  // A closing tag inside the material must not end the fence early.
  const safe = text.replaceAll(`</${tag}>`, `</ ${tag}>`);
  return `<${tag}>\n${safe}\n</${tag}>`;
}
