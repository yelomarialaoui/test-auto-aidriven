import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from 'playwright';
import { COLLECT_ELEMENTS_SCRIPT } from './snapshot-script';
import type { PageElement } from './element-resolver';

/**
 * Fixed, reviewed in-page script (never LLM-generated). Marks short visible text elements near a
 * hidden target as hover candidates, nearest first. Returns how many were marked.
 */
const hoverCandidatesScript = (ref: string): string => `(() => {
  const target = document.querySelector('[data-ai-ref="${ref}"]');
  if (!target) return 0;
  const isVisible = (el) => {
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
  };
  const isShortText = (el) => {
    const text = (el.textContent || '').replace(/\\s+/g, ' ').trim();
    return text.length > 0 && text.length <= 60 && !el.querySelector('a[href], button, input');
  };
  const candidates = [];
  let container = target.parentElement;
  for (let level = 0; container && container !== document.body && level < 5 && candidates.length < 12; level += 1) {
    for (const el of container.querySelectorAll('*')) {
      if (candidates.length >= 12) break;
      if (el.contains(target) || target.contains(el) || candidates.includes(el)) continue;
      if (isVisible(el) && isShortText(el)) candidates.push(el);
    }
    container = container.parentElement;
  }
  candidates.forEach((el, index) => el.setAttribute('data-ai-hover-candidate', String(index)));
  return candidates.length;
})()`;

export interface BrowserOptions {
  headless: boolean;
  slowMoMs: number;
  /** Accept untrusted TLS certificates (self-signed or private CA test environments). */
  ignoreHttpsErrors: boolean;
}

export interface PageSnapshot {
  url: string;
  title: string;
  elements: PageElement[];
  truncated: boolean;
  bodyText: string;
  ariaSnapshot: string;
}

const ARIA_SNAPSHOT_LIMIT = 6000;
const CONTENT_WAIT_MS = 5000;
const INTERACTIVE_ELEMENT_SELECTOR_CHECK = `document.querySelector('a[href], button, input, select, textarea, [role="button"], [role="link"]') !== null || document.body.innerText.trim().length > 0`;

/**
 * Owns one Chromium browser for one run. All page interaction goes through
 * the typed methods below; nothing executes LLM-generated code.
 */
export class BrowserSession {
  private readonly logger = new Logger(BrowserSession.name);
  private browser?: Browser;
  private context?: BrowserContext;
  private page?: Page;

  constructor(private readonly options: BrowserOptions) {}

  async start(): Promise<void> {
    this.browser = await chromium.launch({
      headless: this.options.headless,
      slowMo: this.options.slowMoMs,
    });
    this.context = await this.browser.newContext({
      viewport: { width: 1280, height: 800 },
      ignoreHTTPSErrors: this.options.ignoreHttpsErrors,
    });
    this.page = await this.context.newPage();
  }

  async close(): Promise<void> {
    await this.browser?.close().catch((error: unknown) => this.logger.warn(`Browser close failed: ${String(error)}`));
    this.browser = undefined;
    this.context = undefined;
    this.page = undefined;
  }

  get isStarted(): boolean {
    return this.page !== undefined;
  }

  async goto(url: string): Promise<void> {
    await this.requirePage().goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  }

  currentUrl(): string {
    return this.requirePage().url();
  }

  async title(): Promise<string> {
    return this.requirePage().title();
  }

  async snapshot(): Promise<PageSnapshot> {
    const page = this.requirePage();
    // Single-page apps render after domcontentloaded; give them a moment before judging the page empty.
    await page
      .waitForFunction(INTERACTIVE_ELEMENT_SELECTOR_CHECK, undefined, { timeout: CONTENT_WAIT_MS })
      .catch(() => undefined);
    const raw = (await page.evaluate(COLLECT_ELEMENTS_SCRIPT)) as Omit<PageSnapshot, 'ariaSnapshot'>;
    const aria = await page
      .locator('body')
      .ariaSnapshot({ timeout: 5000 })
      .catch(() => '');
    return { ...raw, ariaSnapshot: aria.slice(0, ARIA_SNAPSHOT_LIMIT) };
  }

  /** Returns a locator for an element stamped by the latest snapshot. */
  refLocator(ref: string): Locator {
    return this.requirePage().locator(`[data-ai-ref="${ref}"]`);
  }

  async refExists(ref: string): Promise<boolean> {
    return (await this.refLocator(ref).count()) === 1;
  }

  /**
   * For an element hidden until a menu is hovered (CSS :hover), hovers nearby short-text
   * candidates, nearest first, until the target becomes visible. The mouse then stays inside
   * the menu, so a following click on the target does not close it.
   */
  async revealByHover(ref: string): Promise<boolean> {
    const page = this.requirePage();
    const count = (await page.evaluate(hoverCandidatesScript(ref))) as number;
    const target = this.refLocator(ref);
    try {
      for (let index = 0; index < count; index += 1) {
        const candidate = page.locator(`[data-ai-hover-candidate="${index}"]`);
        await candidate.hover({ timeout: 2000 }).catch(() => undefined);
        if (await target.isVisible()) return true;
      }
      return false;
    } finally {
      await page.evaluate(
        `document.querySelectorAll('[data-ai-hover-candidate]').forEach((el) => el.removeAttribute('data-ai-hover-candidate'))`,
      );
    }
  }

  async screenshot(quality = 70): Promise<Buffer> {
    return this.requirePage().screenshot({ type: 'jpeg', quality });
  }

  async waitForSettled(): Promise<void> {
    await this.requirePage()
      .waitForLoadState('domcontentloaded', { timeout: 5000 })
      .catch(() => undefined);
  }

  async bodyText(): Promise<string> {
    return this.requirePage()
      .locator('body')
      .innerText({ timeout: 5000 })
      .catch(() => '');
  }

  private requirePage(): Page {
    if (!this.page) {
      throw new Error('Browser session is not started');
    }
    return this.page;
  }
}

@Injectable()
export class BrowserSessionFactory implements OnModuleDestroy {
  private readonly sessions = new Set<BrowserSession>();

  create(options: BrowserOptions): BrowserSession {
    const session = new BrowserSession(options);
    this.sessions.add(session);
    return session;
  }

  release(session: BrowserSession): Promise<void> {
    this.sessions.delete(session);
    return session.close();
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.all([...this.sessions].map((session) => session.close()));
  }
}
