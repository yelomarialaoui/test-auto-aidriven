import type { BrowserSession } from '../browser/browser-session';
import { ToolError } from '../common/tool-error';
import type { AgentEvent, AgentResult, StepRecord } from './agent.types';
import { finishRunSchema, formatSnapshot, reportStepSchema, ALL_TOOLS } from './tools/browser-tools';
import type { Credentials, ToolContext, ToolSpec } from './tools/tool.types';
import type { LlmContentPart, LlmMessage, LlmProvider, LlmToolCall } from './llm/llm.types';
import { buildTaskPrompt, SYSTEM_PROMPT } from './prompts';

const HISTORY_TURNS = 8;
const MAX_CONSECUTIVE_NO_TOOL = 3;
const NO_EFFECT_WARNING_ROUNDS = 3;
const MAX_NO_EFFECT_ROUNDS = 5;
const MAX_TOOL_RESULT_LOG = 500;
const MAX_ATTACHED_SCREENSHOTS = 5;

export interface AiAgentOptions {
  scenario: string;
  startUrl: string;
  credentials: Credentials;
  browser: BrowserSession;
  llm: LlmProvider;
  maxIterations: number;
  sendScreenshots: boolean;
  signal: AbortSignal;
  emit(event: AgentEvent): void;
  saveScreenshot(image: Buffer, label: string): Promise<string>;
}

/** One assistant message plus the tool responses it produced; kept together so history stays valid. */
type HistoryTurn = LlmMessage[];

/**
 * Observe -> decide -> act loop. Each round the model sees a fresh page observation and
 * must answer with exactly one tool call. Control tools (reportStep, finishRun) are handled here.
 */
export class AiAgent {
  private readonly tools: Map<string, ToolSpec> = new Map(ALL_TOOLS.map((tool) => [tool.name, tool]));

  async run(options: AiAgentOptions): Promise<AgentResult> {
    const allowedOrigin = new URL(options.startUrl).origin;
    const ctx: ToolContext = {
      browser: options.browser,
      allowedOrigin,
      credentials: options.credentials,
      signal: options.signal,
      saveScreenshot: options.saveScreenshot,
    };
    const redact = (text: string) => redactSecret(text, options.credentials.password);
    const steps: StepRecord[] = [];
    const history: HistoryTurn[] = [];
    const task: LlmMessage = {
      role: 'user',
      content: buildTaskPrompt({ scenario: options.scenario, startUrl: options.startUrl }),
    };
    const toolDefinitions = ALL_TOOLS.map((tool) => ({
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    }));

    let pendingImage: string | undefined;
    let attachedScreenshots = 0;
    let noToolRounds = 0;
    let noEffectRounds = 0;
    let lastAction: { key: string; fingerprint: string } | undefined;
    let finish: { status: 'passed' | 'failed'; summary: string } | undefined;

    for (let round = 1; round <= options.maxIterations; round += 1) {
      if (options.signal.aborted) {
        return cancelled(steps, round - 1);
      }

      const observation = await this.observe(options, round, pendingImage, redact);
      pendingImage = undefined;
      options.emit({ kind: 'observation', message: observation.summary });

      const messages: LlmMessage[] = [
        { role: 'system', content: SYSTEM_PROMPT },
        task,
        ...history.flat(),
        observation.message,
      ];

      let completion;
      try {
        completion = await options.llm.complete({ messages, tools: toolDefinitions, signal: options.signal });
      } catch (error) {
        if (options.signal.aborted) {
          return cancelled(steps, round);
        }
        throw error;
      }

      if (completion.toolCalls.length === 0) {
        noToolRounds += 1;
        const content = completion.content ? redact(completion.content) : null;
        options.emit({ kind: 'decision', message: content ?? 'Model returned no tool call.' });
        history.push([{ role: 'assistant', content }]);
        if (noToolRounds >= MAX_CONSECUTIVE_NO_TOOL) {
          return this.finalize(steps, round, {
            status: 'failed',
            summary: 'The agent stopped responding with tool calls before completing the scenario.',
          });
        }
        history.push([
          { role: 'user', content: 'You must respond with exactly one tool call. Choose the next browser action or finishRun.' },
        ]);
        trimHistory(history);
        continue;
      }
      noToolRounds = 0;

      // Only the first call is executed; the rest are answered as skipped so the protocol stays valid.
      const [first, ...rest] = completion.toolCalls;
      const actionKey = `${first.name} ${first.arguments ?? ''}`;
      if (actionKey === lastAction?.key && observation.fingerprint === lastAction.fingerprint) {
        noEffectRounds += 1;
      } else {
        noEffectRounds = 1;
      }
      lastAction = { key: actionKey, fingerprint: observation.fingerprint };
      if (noEffectRounds >= MAX_NO_EFFECT_ROUNDS) {
        return this.finalize(steps, round, {
          status: 'failed',
          summary: `Stopped: "${first.name}" was repeated ${noEffectRounds} times without changing the page.`,
        });
      }
      if (noEffectRounds >= NO_EFFECT_WARNING_ROUNDS) {
        history.push([
          {
            role: 'user',
            content: `The same action has been repeated ${noEffectRounds} times and the page did not change. Do not repeat it. Choose a different element or approach, or report the step as failed.`,
          },
        ]);
      }
      const turn: HistoryTurn = [
        {
          role: 'assistant',
          content: completion.content ? redact(completion.content) : null,
          toolCalls: [first, ...rest],
        },
      ];
      const outcome = await this.executeCall(first, { ctx, options, steps, redact });
      turn.push({ role: 'tool', toolCallId: first.id, content: outcome.text });
      if (outcome.screenshot && options.sendScreenshots && attachedScreenshots < MAX_ATTACHED_SCREENSHOTS) {
        pendingImage = outcome.screenshot;
        attachedScreenshots += 1;
      }
      if (outcome.finish) {
        finish = outcome.finish;
      }
      for (const call of rest) {
        turn.push({ role: 'tool', toolCallId: call.id, content: 'Skipped: only one tool call is executed per round.' });
      }
      history.push(turn);
      trimHistory(history);

      if (finish) {
        return this.finalize(steps, round, finish);
      }
    }

    return this.finalize(steps, options.maxIterations, {
      status: 'failed',
      summary: `Reached the maximum of ${options.maxIterations} agent iterations before finishing the scenario.`,
    });
  }

  private finalize(
    steps: StepRecord[],
    iterations: number,
    finish: { status: 'passed' | 'failed'; summary: string },
  ): AgentResult {
    // A run cannot pass if any reported step failed, whatever the model concluded.
    const anyFailedStep = steps.some((step) => step.result === 'failed');
    const status = finish.status === 'passed' && anyFailedStep ? 'failed' : finish.status;
    return { status, summary: finish.summary, steps, iterations };
  }

  private async observe(
    options: AiAgentOptions,
    round: number,
    pendingImage: string | undefined,
    redact: (text: string) => string,
  ): Promise<{ message: LlmMessage; summary: string; fingerprint: string }> {
    let text: string;
    let summary: string;
    try {
      const snapshot = await options.browser.snapshot();
      text = redact(formatSnapshot(snapshot));
      summary = `Round ${round}: ${snapshot.url} — "${snapshot.title}" (${snapshot.elements.length} interactive elements)`;
    } catch (error) {
      text = `Observation failed: ${errorMessage(error)}. Call getPageSnapshot or navigate to recover.`;
      summary = `Round ${round}: observation failed`;
    }

    const header = `Round ${round} of ${options.maxIterations}. Current observation:\n`;
    if (pendingImage) {
      const parts: LlmContentPart[] = [
        { type: 'text', text: `${header}${text}\n\nA screenshot you requested is attached.` },
        { type: 'image', base64Jpeg: pendingImage },
      ];
      return { message: { role: 'user', content: parts }, summary, fingerprint: text };
    }
    return { message: { role: 'user', content: `${header}${text}` }, summary, fingerprint: text };
  }

  private async executeCall(
    call: LlmToolCall,
    context: {
      ctx: ToolContext;
      options: AiAgentOptions;
      steps: StepRecord[];
      redact: (text: string) => string;
    },
  ): Promise<{ text: string; screenshot?: string; finish?: { status: 'passed' | 'failed'; summary: string } }> {
    const { ctx, options, steps, redact } = context;
    let args: unknown;
    try {
      args = call.arguments ? JSON.parse(call.arguments) : {};
    } catch {
      options.emit({ kind: 'error', message: `Invalid JSON arguments for ${call.name}` });
      return { text: 'Error: tool arguments were not valid JSON.' };
    }

    if (call.name === 'reportStep') {
      const parsed = reportStepSchema.safeParse(args);
      if (!parsed.success) {
        return { text: `Error: ${parsed.error.issues.map((issue) => issue.message).join('; ')}` };
      }
      const step: StepRecord = {
        instruction: redact(parsed.data.instruction),
        result: parsed.data.result,
        evidence: redact(parsed.data.evidence),
      };
      steps.push(step);
      options.emit({ kind: 'step', message: `${step.result.toUpperCase()}: ${step.instruction}`, data: { ...step } });
      return { text: 'Step recorded.' };
    }

    if (call.name === 'finishRun') {
      const parsed = finishRunSchema.safeParse(args);
      if (!parsed.success) {
        return { text: `Error: ${parsed.error.issues.map((issue) => issue.message).join('; ')}` };
      }
      const summary = redact(parsed.data.summary);
      options.emit({ kind: 'finish', message: `${parsed.data.status.toUpperCase()}: ${summary}` });
      return { text: 'Run finished.', finish: { status: parsed.data.status, summary } };
    }

    const tool = this.tools.get(call.name);
    if (!tool) {
      return { text: `Error: unknown tool "${call.name}".` };
    }

    const loggedArgs = redact(JSON.stringify(args));
    options.emit({ kind: 'tool', message: `${call.name} ${loggedArgs}`, data: { tool: call.name, args: loggedArgs } });
    try {
      const result = await tool.run(args, ctx);
      const text = redact(result.text);
      options.emit({
        kind: 'tool_result',
        message: truncate(text, MAX_TOOL_RESULT_LOG),
        data: { tool: call.name, ok: true },
      });
      return { text, screenshot: result.screenshot?.toString('base64') };
    } catch (error) {
      if (options.signal.aborted) {
        throw error;
      }
      const message = redact(errorMessage(error));
      const recoverable = error instanceof ToolError;
      options.emit({
        kind: recoverable ? 'tool_result' : 'error',
        message,
        data: { tool: call.name, ok: false },
      });
      return { text: `Error: ${message}` };
    }
  }
}

function cancelled(steps: StepRecord[], iterations: number): AgentResult {
  return { status: 'cancelled', summary: 'Run was cancelled.', steps, iterations };
}

/** Keeps only the most recent turns so the prompt stays small. */
function trimHistory(history: HistoryTurn[]): void {
  while (history.length > HISTORY_TURNS) {
    history.shift();
  }
}

function redactSecret(text: string, secret: string): string {
  return secret ? text.split(secret).join('[REDACTED]') : text;
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
