export const API_BASE = `${(process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001').replace(/\/$/, '')}/api`;

export interface PublicSettings {
  websiteUrl: string;
  username: string;
  hasPassword: boolean;
}

export interface ScenarioSummary {
  id: string;
  title: string;
  fileName: string;
  importedAt: string;
  sourcePath?: string;
}

export interface ScenarioDetail extends ScenarioSummary {
  content: string;
}

export interface FolderImportResult {
  imported: ScenarioSummary[];
  skipped: string[];
}

export interface StepRecord {
  instruction: string;
  result: 'passed' | 'failed';
  evidence: string;
}

export interface RunScreenshot {
  file: string;
  label: string;
  createdAt: string;
}

export type AgentEventKind = 'info' | 'observation' | 'decision' | 'tool' | 'tool_result' | 'step' | 'error' | 'finish' | 'status';

export interface RunEvent {
  seq: number;
  at: string;
  kind: AgentEventKind;
  message: string;
}

export interface RunRecord {
  id: string;
  scenarioId: string;
  scenarioTitle: string;
  websiteUrl: string;
  username: string;
  model: string;
  status: 'running' | 'passed' | 'failed' | 'cancelled' | 'error';
  startedAt: string;
  finishedAt?: string;
  summary?: string;
  error?: string;
  iterations: number;
  steps: StepRecord[];
  screenshots: RunScreenshot[];
  events: RunEvent[];
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    cache: 'no-store',
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const message = typeof body?.message === 'string' ? body.message : `Request failed (${response.status})`;
    throw new Error(Array.isArray(body?.message) ? body.message.join(', ') : message);
  }
  return body as T;
}

export const api = {
  getSettings: () => request<PublicSettings>('/settings'),
  saveSettings: (input: { websiteUrl: string; username: string; password: string }) =>
    request<PublicSettings>('/settings', { method: 'PUT', body: JSON.stringify(input) }),
  listScenarios: () => request<ScenarioSummary[]>('/scenarios'),
  importScenario: (input: { fileName: string; content: string; title?: string }) =>
    request<ScenarioSummary>('/scenarios', { method: 'POST', body: JSON.stringify(input) }),
  importFolder: () => request<FolderImportResult>('/scenarios/import-folder', { method: 'POST' }),
  getScenario: (id: string) => request<ScenarioDetail>(`/scenarios/${encodeURIComponent(id)}`),
  updateScenarioContent: (id: string, content: string) =>
    request<ScenarioSummary>(`/scenarios/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify({ content }) }),
  reimportScenario: (id: string) =>
    request<ScenarioSummary>(`/scenarios/${encodeURIComponent(id)}/reimport`, { method: 'POST' }),
  deleteScenario: (id: string) => request<null>(`/scenarios/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  listRuns: () => request<RunRecord[]>('/runs'),
  cleanRuns: () => request<{ deleted: number }>('/runs', { method: 'DELETE' }),
  startRun: (scenarioId: string) => request<RunRecord>('/runs', { method: 'POST', body: JSON.stringify({ scenarioId }) }),
  getRun: (id: string) => request<RunRecord>(`/runs/${encodeURIComponent(id)}`),
  cancelRun: (id: string) => request<RunRecord>(`/runs/${encodeURIComponent(id)}/cancel`, { method: 'POST' }),
  screenshotUrl: (runId: string, file: string) =>
    `${API_BASE}/runs/${encodeURIComponent(runId)}/screenshots/${encodeURIComponent(file)}`,
  liveFrameUrl: (runId: string) => `${API_BASE}/runs/${encodeURIComponent(runId)}/live.jpg`,
};
