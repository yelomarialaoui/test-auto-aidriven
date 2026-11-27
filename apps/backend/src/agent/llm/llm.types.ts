export type LlmMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string | LlmContentPart[] }
  | { role: 'assistant'; content: string | null; toolCalls?: LlmToolCall[] }
  | { role: 'tool'; toolCallId: string; content: string };

export type LlmContentPart = { type: 'text'; text: string } | { type: 'image'; base64Jpeg: string };

export interface LlmToolCall {
  id: string;
  name: string;
  arguments: string;
}

export interface LlmToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface LlmCompletionRequest {
  messages: LlmMessage[];
  tools: LlmToolDefinition[];
  signal?: AbortSignal;
}

export interface LlmCompletion {
  content: string | null;
  toolCalls: LlmToolCall[];
}

/** Provider-neutral chat model with tool calling. Implementations must not leak SDK types. */
export interface LlmProvider {
  readonly name: string;
  readonly model: string;
  complete(request: LlmCompletionRequest): Promise<LlmCompletion>;
}

export const LLM_PROVIDER = Symbol('LLM_PROVIDER');
