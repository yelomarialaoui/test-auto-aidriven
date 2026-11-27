import { ToolError } from '../common/tool-error';

export const ALLOWED_PROTOCOLS = new Set(['http:', 'https:']);

/** Resolves a navigation target and enforces that it stays on the configured website origin. */
export function resolveAllowedUrl(input: string, allowedOrigin: string): string {
  let target: URL;
  try {
    target = new URL(input, allowedOrigin);
  } catch {
    throw new ToolError(`Invalid URL: ${input}`);
  }
  if (!ALLOWED_PROTOCOLS.has(target.protocol)) {
    throw new ToolError(`Only http/https URLs are allowed, got ${target.protocol}`);
  }
  if (target.origin !== allowedOrigin) {
    throw new ToolError(`Navigation outside the configured website (${allowedOrigin}) is not allowed`);
  }
  return target.href;
}
