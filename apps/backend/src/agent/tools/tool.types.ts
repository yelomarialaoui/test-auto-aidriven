import { z } from 'zod';
import type { BrowserSession } from '../../browser/browser-session';

export interface Credentials {
  username: string;
  password: string;
}

export interface ToolContext {
  browser: BrowserSession;
  /** Origin of the configured website; navigation outside it is refused. */
  allowedOrigin: string;
  credentials: Credentials;
  /** Aborted when the run is cancelled; long-running tools must honour it. */
  signal: AbortSignal;
  saveScreenshot(image: Buffer, label: string): Promise<string>;
}

export interface ToolResult {
  text: string;
  /** Image to attach to the next observation (vision), when the tool produced one. */
  screenshot?: Buffer;
}

/** Provider-neutral tool description. `parameters` is a plain JSON Schema object. */
export interface ToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  run(rawArgs: unknown, ctx: ToolContext): Promise<ToolResult>;
}

export function toJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _ignored, ...json } = z.toJSONSchema(schema, { io: 'input' }) as Record<string, unknown> & {
    $schema?: string;
  };
  return json;
}
