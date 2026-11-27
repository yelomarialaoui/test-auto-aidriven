import type { LlmProvider } from './llm.types';
import { OpenAiLlmProvider } from './openai-llm.provider';

export interface LlmSettings {
  openAi: { apiKey?: string; model: string };
}

/**
 * Builds the configured provider. Throws synchronously when credentials are missing,
 * so callers can report a configuration error before a run starts.
 */
export function createLlmProvider(settings: LlmSettings): LlmProvider {
  const { apiKey, model } = settings.openAi;
  if (!apiKey) {
    throw new Error('OPENAI_API_KEY is not set. Add it to .env to start AI-driven runs.');
  }
  return new OpenAiLlmProvider({ apiKey, model });
}
