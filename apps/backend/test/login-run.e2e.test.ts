import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';

const dataDir = mkdtempSync(join(tmpdir(), 'ai-e2e-'));
process.env.DATA_DIR = dataDir;
process.env.BROWSER_HEADLESS = 'true';
process.env.BROWSER_SLOW_MO_MS = '0';

import { loadConfig } from '../src/config/app-config';
import { ScenarioService } from '../src/scenarios/scenario.service';
import { SettingsService } from '../src/settings/settings.service';
import { RunRepository } from '../src/runs/run.repository';
import { RunExecutor } from '../src/runs/run-executor';
import { MAX_STORED_EVENTS, RunsService } from '../src/runs/runs.service';
import { BrowserSessionFactory } from '../src/browser/browser-session';
import type * as type from '../src/agent/llm/llm.types';

const PASSWORD = 'correct-horse-battery';
const USERNAME = 'tester@example.com';

/** Minimal login site with the same accessible names a real shop would expose. */
function startSite(): Promise<Server> {
  const page = (body: string) =>
    `<!doctype html><html><head><title>Shop</title></head><body>${body}</body></html>`;
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    if (req.method === 'GET' && req.url === '/') {
      res.end(page('<a href="/login" aria-label="User account">account</a><h1>Welcome to the shop</h1>'));
      return;
    }
    if (req.method === 'GET' && req.url === '/login') {
      res.end(
        page(`<form method="post" action="/login" role="dialog" aria-label="Sign in">
          <label for="email">Email address</label><input id="email" name="email" type="email" />
          <label for="password">Password</label><input id="password" name="password" type="password" />
          <button type="submit">Sign in</button></form>`),
      );
      return;
    }
    if (req.method === 'POST' && req.url === '/login') {
      let body = '';
      req.on('data', (chunk: Buffer) => (body += chunk.toString()));
      req.on('end', () => {
        const form = new URLSearchParams(body);
        const ok = form.get('email') === USERNAME && form.get('password') === PASSWORD;
        res.statusCode = ok ? 200 : 401;
        res.end(
          page(
            ok
              ? '<div role="status">Welcome back, tester! You are logged in.</div>'
              : '<div role="alert">Invalid email or password.</div>',
          ),
        );
      });
      return;
    }
    res.statusCode = 404;
    res.end('not found');
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

/** Scripted stand-in for the OpenAI provider: returns the next tool call in order. */
function scriptedLlm(calls: Array<{ name: string; args: Record<string, unknown> }>) {
  let index = 0;
  return {
    name: 'scripted',
    model: 'scripted-1',
    async complete(): Promise<{ content: string | null; toolCalls: type.LlmToolCall[] }> {
      const next = calls[index];
      if (!next) throw new Error(`Scripted LLM ran out of calls at step ${index}`);
      index += 1;
      return {
        content: null,
        toolCalls: [{ id: `call-${index}`, name: next.name, arguments: JSON.stringify(next.args) }],
      };
    },
  };
}

let site: Server;
let siteUrl = '';
let scenarios: ScenarioService;
let settings: SettingsService;
let repository: RunRepository;
let executor: RunExecutor;

before(async () => {
  site = await startSite();
  siteUrl = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`;
  const config = loadConfig(process.env);
  scenarios = new ScenarioService(config);
  settings = new SettingsService(config);
  repository = new RunRepository(config);
  executor = new RunExecutor(new BrowserSessionFactory(), config);
});

after(() => {
  site?.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const LOGIN_SCENARIO = `# Login\n\n1. Open the home page.\n2. Click the user account icon.\n3. Enter the username.\n4. Enter the password.\n5. Submit the form.\n6. Verify the welcome message.\n`;

async function runScenario(calls: Array<{ name: string; args: Record<string, unknown> }>) {
  await settings.update({ websiteUrl: siteUrl, username: USERNAME, password: PASSWORD });
  writeFileSync(join(dataDir, 'login.md'), LOGIN_SCENARIO);
  const scenario = await scenarios.importFile(join(dataDir, 'login.md'));
  const service = new RunsService(repository, scenarios, settings, executor, () => scriptedLlm(calls));
  const started = await service.start(scenario.id);
  for (let i = 0; i < 240; i += 1) {
    const current = await service.get(started.id);
    if (current.status !== 'running') return current;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('Run did not finish in time');
}

const loginSteps = [
  { name: 'getPageSnapshot', args: {} },
  { name: 'click', args: { elementDescription: 'User account' } },
  { name: 'fill', args: { elementDescription: 'Email address', value: '{{username}}' } },
  { name: 'fill', args: { elementDescription: 'Password', value: '{{password}}' } },
  { name: 'click', args: { elementDescription: 'Sign in' } },
  { name: 'getPageSnapshot', args: {} },
  { name: 'finishRun', args: { status: 'passed', summary: 'Signed in successfully.' } },
];

test('AI run logs in through real Chromium with credential placeholders', { timeout: 180_000 }, async () => {
  const run = await runScenario(loginSteps);

  assert.equal(run.status, 'passed', JSON.stringify(run.events.slice(-3)));
  assert.ok(run.events.length <= MAX_STORED_EVENTS, 'only the last log lines are kept on the run');
  assert.equal(run.events.at(-1)?.kind, 'finish');
  const serialized = readFileSync(join(dataDir, 'runs', run.id, 'run.json'), 'utf8');
  assert.ok(!serialized.includes(PASSWORD), 'real password must never be persisted in run logs');
});
