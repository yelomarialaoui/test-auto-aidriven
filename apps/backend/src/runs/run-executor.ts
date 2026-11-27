import { Inject, Injectable } from '@nestjs/common';
import { AiAgent } from '../agent/ai-agent';
import type { AgentEvent, AgentResult } from '../agent/agent.types';
import type { LlmProvider } from '../agent/llm/llm.types';
import type { Credentials } from '../agent/tools/tool.types';
import { BrowserSessionFactory } from '../browser/browser-session';
import { APP_CONFIG, type AppConfig } from '../config/app-config';

const FRAME_INTERVAL_MS = 1000;
const FRAME_QUALITY = 60;

/** What the executor needs from the run registry: a sink for events, screenshots and live frames. */
export interface RunHandle {
  readonly signal: AbortSignal;
  log(event: AgentEvent): void;
  addScreenshot(image: Buffer, label: string): Promise<string>;
  setFrame(jpeg: Buffer): void;
}

export interface ExecutionInput {
  scenario: string;
  startUrl: string;
  credentials: Credentials;
  llm: LlmProvider;
}

/** Owns the browser lifecycle for one run and drives the AI agent. */
@Injectable()
export class RunExecutor {
  constructor(
    private readonly browsers: BrowserSessionFactory,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async execute(handle: RunHandle, input: ExecutionInput): Promise<AgentResult> {
    const browser = this.browsers.create({
      headless: this.config.browser.headless,
      slowMoMs: this.config.browser.slowMoMs,
      ignoreHttpsErrors: this.config.browser.ignoreHttpsErrors,
    });
    let framePump: Promise<void> | undefined;
    let stopFrames = false;

    try {
      await browser.start();
      framePump = this.pumpFrames(browser, handle, () => stopFrames);

      const agent = new AiAgent();
      return await agent.run({
        scenario: input.scenario,
        startUrl: input.startUrl,
        credentials: input.credentials,
        browser,
        llm: input.llm,
        maxIterations: this.config.agent.maxIterations,
        sendScreenshots: this.config.agent.sendScreenshots,
        signal: handle.signal,
        emit: (event) => handle.log(event),
        saveScreenshot: (image, label) => handle.addScreenshot(image, label),
      });
    } finally {
      stopFrames = true;
      await framePump;
      await this.browsers.release(browser);
    }
  }

  /** Captures the page about once per second for the live view. Captures never overlap. */
  private async pumpFrames(
    browser: { screenshot(quality?: number): Promise<Buffer> },
    handle: RunHandle,
    shouldStop: () => boolean,
  ): Promise<void> {
    while (!shouldStop()) {
      try {
        handle.setFrame(await browser.screenshot(FRAME_QUALITY));
      } catch {
        // The page may be navigating or closing; the next tick retries.
      }
      await new Promise((resolve) => setTimeout(resolve, FRAME_INTERVAL_MS));
    }
  }
}
