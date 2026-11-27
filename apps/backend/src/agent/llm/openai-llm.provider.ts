import OpenAI from 'openai';
import type { ChatCompletionMessageParam, ChatCompletionTool } from 'openai/resources/chat/completions';
import type { LlmCompletion, LlmCompletionRequest, LlmMessage, LlmProvider } from './llm.types';

export interface OpenAiProviderOptions {
  apiKey: string;
  model: string;
  baseURL?: string;
}

/** The only module that depends on the OpenAI SDK. */
export class OpenAiLlmProvider implements LlmProvider {
  readonly name = 'openai';
  readonly model: string;
  private readonly client: OpenAI;

  constructor(options: OpenAiProviderOptions) {
    this.model = options.model;
    this.client = new OpenAI({ apiKey: options.apiKey, baseURL: options.baseURL });
  }

  async complete(request: LlmCompletionRequest): Promise<LlmCompletion> {
    const tools: ChatCompletionTool[] = request.tools.map((tool) => ({
      type: 'function',
      function: { name: tool.name, description: tool.description, parameters: tool.parameters },
    }));

    const response = await this.client.chat.completions.create(
      {
        model: this.model,
        messages: request.messages.map(toOpenAiMessage),
        tools,
        tool_choice: 'auto',
        parallel_tool_calls: false,
      },
      { signal: request.signal },
    );

    const message = response.choices[0]?.message;
    const toolCalls = (message?.tool_calls ?? []).flatMap((call) =>
      call.type === 'function'
        ? [{ id: call.id, name: call.function.name, arguments: call.function.arguments }]
        : [],
    );
    return { content: message?.content ?? null, toolCalls };
  }
}

function toOpenAiMessage(message: LlmMessage): ChatCompletionMessageParam {
  switch (message.role) {
    case 'system':
      return { role: 'system', content: message.content };
    case 'user':
      if (typeof message.content === 'string') {
        return { role: 'user', content: message.content };
      }
      return {
        role: 'user',
        content: message.content.map((part) =>
          part.type === 'text'
            ? { type: 'text' as const, text: part.text }
            : {
                type: 'image_url' as const,
                image_url: { url: `data:image/jpeg;base64,${part.base64Jpeg}`, detail: 'auto' as const },
              },
        ),
      };
    case 'assistant':
      return {
        role: 'assistant',
        content: message.content,
        tool_calls: message.toolCalls?.map((call) => ({
          id: call.id,
          type: 'function' as const,
          function: { name: call.name, arguments: call.arguments },
        })),
      };
    case 'tool':
      return { role: 'tool', tool_call_id: message.toolCallId, content: message.content };
  }
}
