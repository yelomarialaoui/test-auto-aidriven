export type AgentEventKind = 'info' | 'observation' | 'decision' | 'tool' | 'tool_result' | 'step' | 'error' | 'finish';

export interface AgentEvent {
  kind: AgentEventKind;
  message: string;
  data?: Record<string, unknown>;
}

export interface StepRecord {
  instruction: string;
  result: 'passed' | 'failed';
  evidence: string;
}

export interface AgentResult {
  status: 'passed' | 'failed' | 'cancelled';
  summary: string;
  steps: StepRecord[];
  iterations: number;
}
