import { resolve } from 'node:path';
import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';

loadDotenv({ path: [resolve(process.cwd(), '.env'), resolve(process.cwd(), '../../.env')], quiet: true });

const booleanFromString = (defaultValue: boolean) =>
  z
    .enum(['true', 'false'])
    .default(defaultValue ? 'true' : 'false')
    .transform((value) => value === 'true');

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3001),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),
  DATA_DIR: z.string().default('./data'),
  SCENARIOS_DIR: z.string().default('./scenarios'),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_MODEL: z.string().default('gpt-4o'),
  TARGET_URL: z.string().optional(),
  TEST_USERNAME: z.string().optional(),
  TEST_PASSWORD: z.string().optional(),
  BROWSER_HEADLESS: booleanFromString(false),
  BROWSER_SLOW_MO_MS: z.coerce.number().int().min(0).default(300),
  BROWSER_IGNORE_HTTPS_ERRORS: booleanFromString(false),
  AGENT_MAX_ITERATIONS: z.coerce.number().int().min(1).max(200).default(40),
  AGENT_SEND_SCREENSHOTS: booleanFromString(true),
});

export interface AppConfig {
  port: number;
  corsOrigin: string;
  dataDir: string;
  scenariosDir: string;
  openAi: { apiKey?: string; model: string };
  defaults: { websiteUrl?: string; username?: string; password?: string };
  browser: { headless: boolean; slowMoMs: number; ignoreHttpsErrors: boolean };
  agent: { maxIterations: number; sendScreenshots: boolean };
}

export const APP_CONFIG = Symbol('APP_CONFIG');

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.parse(env);
  return {
    port: parsed.PORT,
    corsOrigin: parsed.CORS_ORIGIN,
    dataDir: resolve(process.cwd(), parsed.DATA_DIR),
    scenariosDir: resolve(process.cwd(), parsed.SCENARIOS_DIR),
    openAi: { apiKey: parsed.OPENAI_API_KEY || undefined, model: parsed.OPENAI_MODEL },
    defaults: {
      websiteUrl: parsed.TARGET_URL || undefined,
      username: parsed.TEST_USERNAME || undefined,
      password: parsed.TEST_PASSWORD || undefined,
    },
    browser: {
      headless: parsed.BROWSER_HEADLESS,
      slowMoMs: parsed.BROWSER_SLOW_MO_MS,
      ignoreHttpsErrors: parsed.BROWSER_IGNORE_HTTPS_ERRORS,
    },
    agent: { maxIterations: parsed.AGENT_MAX_ITERATIONS, sendScreenshots: parsed.AGENT_SEND_SCREENSHOTS },
  };
}
