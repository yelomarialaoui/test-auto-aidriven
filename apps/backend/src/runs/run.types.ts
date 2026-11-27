import type { AgentEventKind, StepRecord } from '../agent/agent.types';

export type RunStatus = 'running' | 'passed' | 'failed' | 'cancelled' | 'error';

export interface RunEvent {
  seq: number;
  at: string;
  kind: AgentEventKind | 'status';
  message: string;
  data?: Record<string, unknown>;
}

export interface RunScreenshot {
  file: string;
  label: string;
  createdAt: string;
}

export interface RunRecord {
  id: string;
  scenarioId: string;
  scenarioTitle: string;
  websiteUrl: string;
  username: string;
  model: string;
  status: RunStatus;
  startedAt: string;
  finishedAt?: string;
  summary?: string;
  error?: string;
  iterations: number;
  steps: StepRecord[];
  screenshots: RunScreenshot[];
  events: RunEvent[];
}
