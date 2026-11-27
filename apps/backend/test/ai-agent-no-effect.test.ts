import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AiAgent } from '../src/agent/ai-agent';
import type { LlmCompletionRequest, LlmProvider } from '../src/agent/llm/llm.types';
import type { BrowserSession, PageSnapshot } from '../src/browser/browser-session';

const snapshot: PageSnapshot = {
  url: 'https://site.test/',
  title: 'Site',
  elements: [],
  truncated: false,
  bodyText: '',
  ariaSnapshot: '',
};

const fakeBrowser = { snapshot: async () => snapshot } as unknown as BrowserSession;

function repeatingLlm(): LlmProvider {
  return {
    name: 'fake',
    model: 'fake',
    complete: async (_request: LlmCompletionRequest) => ({
      content: null,
      toolCalls: [{ id: 'call', name: 'getPageSnapshot', arguments: '{}' }],
    }),
  };
}

test('agent stops with a reason when the same action repeats without changing the page', async () => {
  const agent = new AiAgent();
  const result = await agent.run({
    scenario: 'Open the page.',
    startUrl: 'https://site.test/',
    credentials: { username: 'u', password: 'p' },
    browser: fakeBrowser,
    llm: repeatingLlm(),
    maxIterations: 40,
    sendScreenshots: false,
    signal: new AbortController().signal,
    emit: () => undefined,
    saveScreenshot: async () => 'unused',
  });

  assert.equal(result.status, 'failed');
  assert.match(result.summary, /repeated 5 times without changing the page/);
  assert.equal(result.iterations, 5);
});
