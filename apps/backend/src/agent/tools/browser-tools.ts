import type { Locator } from 'playwright';
import { z } from 'zod';
import { findBestElement, type PageElement } from '../../browser/element-resolver';
import type { PageSnapshot } from '../../browser/browser-session';
import { resolveAllowedUrl } from '../../browser/url-policy';
import { ToolError } from '../../common/tool-error';
import { toJsonSchema, type ToolContext, type ToolResult, type ToolSpec } from './tool.types';

const REF_PATTERN = /^e\d+$/;
const POLL_INTERVAL_MS = 500;
const DEFAULT_WAIT_MS = 10_000;
const MAX_WAIT_MS = 30_000;

const DESCRIPTION_HELP =
  'Human-readable description of the element, e.g. "User account icon", "Email field", "Sign in button". Prefer ref when you have one from getPageSnapshot.';

const targetShape = {
  elementDescription: z.string().min(1).optional().describe(DESCRIPTION_HELP),
  ref: z
    .string()
    .regex(REF_PATTERN)
    .optional()
    .describe('Element reference such as "e3" from the latest getPageSnapshot. Preferred when available.'),
};

type Target = { elementDescription?: string; ref?: string };

const requireTarget = (args: Target): boolean => Boolean(args.ref || args.elementDescription);
const TARGET_MESSAGE = 'Provide either elementDescription or ref';

function withTarget<T extends z.ZodRawShape>(shape: T) {
  return z.object({ ...targetShape, ...shape }).refine((args) => requireTarget(args as Target), {
    message: TARGET_MESSAGE,
  });
}

const navigateSchema = z.object({
  url: z.string().min(1).describe('Absolute URL on the configured website, e.g. https://shop.example.com/'),
});
const emptySchema = z.object({});
const clickSchema = withTarget({});
const fillSchema = withTarget({
  value: z
    .string()
    .describe('Text to type. Use the placeholder {{username}} or {{password}} for credentials; never invent a password.'),
});
const selectOptionSchema = withTarget({
  value: z.string().min(1).describe('Visible text (or value) of the option to select.'),
});
const waitSchema = withTarget({
  timeoutMs: z.number().int().min(100).max(MAX_WAIT_MS).optional().describe('Maximum wait, default 10000 ms.'),
});
const screenshotSchema = z.object({
  label: z.string().max(60).optional().describe('Short label describing why the screenshot is taken.'),
});
const verifySchema = withTarget({
  expectedText: z.string().min(1).optional().describe('Text that must be visible somewhere on the page.'),
});
export const reportStepSchema = z.object({
  instruction: z.string().min(1).describe('The human instruction being executed.'),
  result: z.enum(['passed', 'failed']),
  evidence: z.string().min(1).describe('What was observed that proves the result.'),
});
export const finishRunSchema = z.object({
  status: z.enum(['passed', 'failed']),
  summary: z.string().min(1).describe('Final human-readable summary of the scenario outcome.'),
});

interface ResolvedTarget {
  ref: string;
  locator: ReturnType<ToolContext['browser']['refLocator']>;
  label: string;
}

const describe = (element: PageElement): string => `${element.role} "${element.name}" [${element.ref}]`;

/** Icon toggles (e.g. a checkbox drawn as an image next to links) are clicked on their leading icon, not their centre. */
async function clickPosition(locator: Locator): Promise<{ position?: { x: number; y: number } }> {
  const isIconToggle = await locator.getAttribute('data-ai-icon-toggle').then((value) => value !== null);
  return isIconToggle ? { position: { x: 10, y: 10 } } : {};
}

async function resolveTarget(ctx: ToolContext, target: Target): Promise<ResolvedTarget> {
  if (target.ref) {
    if (!(await ctx.browser.refExists(target.ref))) {
      throw new ToolError(`Ref ${target.ref} is not on the current page. Call getPageSnapshot and retry with a fresh ref.`);
    }
    return { ref: target.ref, locator: ctx.browser.refLocator(target.ref), label: target.ref };
  }
  const description = target.elementDescription!;
  const snapshot = await ctx.browser.snapshot();
  const match = findBestElement(description, snapshot.elements);
  if (match.kind === 'none') {
    throw new ToolError(
      `No element matches "${description}". Call getPageSnapshot to inspect the page, then retry with a different description or a ref.`,
    );
  }
  if (match.kind === 'ambiguous') {
    const candidates = match.candidates.map(describe).join('; ');
    throw new ToolError(`"${description}" matches several elements: ${candidates}. Retry with ref set to one of them.`);
  }
  return { ref: match.element.ref, locator: ctx.browser.refLocator(match.element.ref), label: describe(match.element) };
}

/** Replaces {{username}} / {{password}} placeholders; the LLM never sees real secret values. */
export function substituteCredentials(value: string, ctx: ToolContext): string {
  return value.replace(/\{\{(\w+)\}\}/g, (_match, key: string) => {
    if (key === 'username') return ctx.credentials.username;
    if (key === 'password') return ctx.credentials.password;
    throw new ToolError(`Unknown placeholder {{${key}}}. Only {{username}} and {{password}} are supported.`);
  });
}

function formatElement(element: PageElement): string {
  const parts = [`[${element.ref}] ${element.role} "${element.name}"`];
  if (element.type) parts.push(`type=${element.type}`);
  if (element.value !== undefined) parts.push(`value="${element.value}"`);
  if (element.options?.length) parts.push(`options=[${element.options.join(', ')}]`);
  if (element.checked !== undefined) parts.push(`checked=${element.checked}`);
  if (element.disabled) parts.push('disabled');
  return `- ${parts.join(' ')}`;
}

export function formatSnapshot(snapshot: PageSnapshot): string {
  const hasElements = snapshot.elements.length > 0;
  const elements = hasElements
    ? snapshot.elements.map(formatElement).join('\n')
    : '(no visible interactive elements)';
  // The accessibility excerpt repeats the element list, so it is only sent when no element list exists.
  const lines = [
    `URL: ${snapshot.url}`,
    `Title: ${snapshot.title}`,
    `Interactive elements${snapshot.truncated ? ' (truncated)' : ''}:`,
    elements,
    '',
  ];
  if (!hasElements) {
    lines.push('Accessibility tree (excerpt):', snapshot.ariaSnapshot || '(empty)', '');
  }
  lines.push('Visible page text (excerpt):', snapshot.bodyText || '(empty)');
  return lines.join('\n');
}

const normalize = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase();

function tool<S extends z.ZodType>(
  name: string,
  description: string,
  schema: S,
  execute: (args: z.output<S>, ctx: ToolContext) => Promise<ToolResult>,
): ToolSpec {
  return {
    name,
    description,
    parameters: toJsonSchema(schema),
    async run(rawArgs, ctx) {
      const parsed = schema.safeParse(rawArgs);
      if (!parsed.success) {
        throw new ToolError(`Invalid arguments: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`);
      }
      return execute(parsed.data as z.output<S>, ctx);
    },
  };
}

export const BROWSER_TOOLS: ToolSpec[] = [
  tool(
    'navigate',
    'Open a URL in the browser. Only URLs on the configured website are allowed.',
    navigateSchema,
    async (args, ctx) => {
      const href = resolveAllowedUrl(args.url, ctx.allowedOrigin);
      await ctx.browser.goto(href);
      await ctx.browser.waitForSettled();
      return { text: `Navigated to ${ctx.browser.currentUrl()} (title: "${await ctx.browser.title()}").` };
    },
  ),
  tool(
    'getPageSnapshot',
    'Observe the current page: URL, title, visible interactive elements with refs (role, accessible name, value), accessibility tree and visible text. Call this before acting on an unfamiliar page.',
    emptySchema,
    async (_args, ctx) => {
      const snapshot = await ctx.browser.snapshot();
      return { text: formatSnapshot(snapshot) };
    },
  ),
  tool(
    'click',
    'Click an element identified by description or ref.',
    clickSchema,
    async (args, ctx) => {
      const target = await resolveTarget(ctx, args);
      if (!(await target.locator.isVisible())) {
        await ctx.browser.revealByHover(target.ref);
      }
      await target.locator.click({ timeout: 10_000, ...(await clickPosition(target.locator)) }).catch((error: unknown) => {
        if (String(error).includes('intercepts pointer events')) {
          throw new ToolError(
            `"${target.label}" is covered by another element. If a dialog is open, act on its buttons (take a fresh getPageSnapshot, since dialog elements are listed first). Otherwise dismiss the overlay, then retry.`,
          );
        }
        throw error;
      });
      await ctx.browser.waitForSettled();
      return { text: `Clicked ${target.label}.` };
    },
  ),
  tool(
    'hover',
    'Move the mouse over an element identified by description or ref, without clicking. Use it to open hover menus (dropdowns that appear on mouse over); then call getPageSnapshot to see the revealed items.',
    clickSchema,
    async (args, ctx) => {
      const target = await resolveTarget(ctx, args);
      await target.locator.hover({ timeout: 10_000 });
      await ctx.browser.waitForSettled();
      return { text: `Hovered over ${target.label}.` };
    },
  ),
  tool(
    'fill',
    'Type a value into a text field identified by description or ref. Use {{username}} and {{password}} for credentials.',
    fillSchema,
    async (args, ctx) => {
      const target = await resolveTarget(ctx, args);
      await target.locator.fill(substituteCredentials(args.value, ctx), { timeout: 10_000 });
      return { text: `Filled ${target.label} with ${args.value}.` };
    },
  ),
  tool(
    'selectOption',
    'Select an option in a dropdown (select element) identified by description or ref.',
    selectOptionSchema,
    async (args, ctx) => {
      const target = await resolveTarget(ctx, args);
      try {
        await target.locator.selectOption({ label: args.value }, { timeout: 10_000 });
      } catch {
        await target.locator.selectOption({ value: args.value }, { timeout: 10_000 });
      }
      return { text: `Selected "${args.value}" in ${target.label}.` };
    },
  ),
  tool(
    'waitForElement',
    'Wait until an element identified by description or ref appears and is visible.',
    waitSchema,
    async (args, ctx) => {
      const timeoutMs = args.timeoutMs ?? DEFAULT_WAIT_MS;
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (args.ref) {
          if ((await ctx.browser.refExists(args.ref)) && (await ctx.browser.refLocator(args.ref).isVisible())) {
            return { text: `Element ${args.ref} is visible.` };
          }
        } else {
          const snapshot = await ctx.browser.snapshot();
          const match = findBestElement(args.elementDescription!, snapshot.elements);
          if (match.kind === 'found') {
            return { text: `Element found: ${describe(match.element)}.` };
          }
        }
        if (ctx.signal.aborted) {
          throw new ToolError('Run cancelled');
        }
        await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
      }
      throw new ToolError(`Timed out after ${timeoutMs} ms waiting for "${args.elementDescription ?? args.ref}".`);
    },
  ),
  tool(
    'takeScreenshot',
    'Capture a screenshot of the page and save it to the report. It is attached to your next observation only while the per-run screenshot budget lasts, so prefer text observations and use this only for visual evidence.',
    screenshotSchema,
    async (args, ctx) => {
      const image = await ctx.browser.screenshot(80);
      const file = await ctx.saveScreenshot(image, args.label ?? 'screenshot');
      return { text: `Screenshot saved as ${file}.`, screenshot: image };
    },
  ),
  tool(
    'verifyElement',
    'Check whether an element (by description or ref) is present on the page and optionally whether some text is visible. Returns a result; it does not fail the run.',
    verifySchema,
    async (args, ctx) => {
      let elementFound = false;
      let matched = 'none';
      if (args.ref) {
        elementFound = (await ctx.browser.refExists(args.ref)) && (await ctx.browser.refLocator(args.ref).isVisible());
        matched = args.ref;
      } else {
        const snapshot = await ctx.browser.snapshot();
        const match = findBestElement(args.elementDescription!, snapshot.elements);
        if (match.kind === 'found') {
          elementFound = true;
          matched = describe(match.element);
        }
      }
      let textFound: boolean | undefined;
      if (args.expectedText) {
        textFound = normalize(await ctx.browser.bodyText()).includes(normalize(args.expectedText));
      }
      const verified = elementFound && (textFound ?? true);
      return {
        text: JSON.stringify({ verified, elementFound, matchedElement: matched, expectedTextFound: textFound ?? null }),
      };
    },
  ),
  tool('getCurrentUrl', 'Return the current page URL and title.', emptySchema, async (_args, ctx) => ({
    text: `URL: ${ctx.browser.currentUrl()}\nTitle: ${await ctx.browser.title()}`,
  })),
];

/** Control tools end or annotate the loop; the agent handles their side effects. */
export const CONTROL_TOOLS: ToolSpec[] = [
  tool(
    'reportStep',
    'Record the outcome of one human instruction from the scenario. Call after verifying each important step.',
    reportStepSchema,
    async () => ({ text: 'Step recorded.' }),
  ),
  tool(
    'finishRun',
    'End the test run with a final status once the scenario is complete or cannot be completed.',
    finishRunSchema,
    async () => ({ text: 'Run finished.' }),
  ),
];

export const ALL_TOOLS: ToolSpec[] = [...BROWSER_TOOLS, ...CONTROL_TOOLS];
