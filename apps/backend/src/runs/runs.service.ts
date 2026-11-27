import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  MessageEvent,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Observable, Subject, Subscription } from 'rxjs';
import type { AgentEvent, AgentResult } from '../agent/agent.types';
import type { LlmProvider } from '../agent/llm/llm.types';
import { ScenarioService } from '../scenarios/scenario.service';
import { SettingsService } from '../settings/settings.service';
import { RunExecutor, type RunHandle } from './run-executor';
import { RunRepository } from './run.repository';
import type { RunEvent, RunRecord } from './run.types';

/** Factory for the LLM provider. Called when a run starts so configuration errors surface as HTTP 400. */
export const LLM_PROVIDER_FACTORY = Symbol('LLM_PROVIDER_FACTORY');
export type LlmProviderFactory = () => LlmProvider;

/** Number of log lines kept on each run record; older lines are dropped. */
export const MAX_STORED_EVENTS = 10;

interface ActiveRun {
  record: RunRecord;
  controller: AbortController;
  events: Subject<RunEvent>;
  frame?: Buffer;
  lastSeq: number;
}

@Injectable()
export class RunsService implements OnModuleInit {
  private readonly logger = new Logger(RunsService.name);
  private active?: ActiveRun;
  private starting = false;

  constructor(
    private readonly repository: RunRepository,
    private readonly scenarios: ScenarioService,
    private readonly settings: SettingsService,
    private readonly executor: RunExecutor,
    @Inject(LLM_PROVIDER_FACTORY) private readonly createLlm: LlmProviderFactory,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.repository.markInterruptedRuns();
  }

  async start(scenarioId: string): Promise<RunRecord> {
    if (this.active || this.starting) {
      throw new ConflictException('A run is already in progress');
    }
    this.starting = true;
    try {
      const scenario = await this.scenarios.get(scenarioId);
      const settings = await this.settings.getResolved();
      if (!settings.websiteUrl) {
        throw new BadRequestException('Configure a website URL in settings before starting a run');
      }
      if (!settings.username || !settings.password) {
        throw new BadRequestException('Configure test credentials in settings before starting a run');
      }

      let llm: LlmProvider;
      try {
        llm = this.createLlm();
      } catch (error) {
        throw new BadRequestException(error instanceof Error ? error.message : 'LLM is not configured');
      }

      const record: RunRecord = {
        id: randomUUID(),
        scenarioId: scenario.id,
        scenarioTitle: scenario.title,
        websiteUrl: settings.websiteUrl,
        username: settings.username,
        model: llm.model,
        status: 'running',
        startedAt: new Date().toISOString(),
        iterations: 0,
        steps: [],
        screenshots: [],
        events: [],
      };
      const active: ActiveRun = { record, controller: new AbortController(), events: new Subject(), lastSeq: 0 };
      this.active = active;
      await this.repository.save(record);
      this.log({ kind: 'info', message: `Run started for "${scenario.title}" against ${settings.websiteUrl}` });

      void this.execute(active, {
        scenario: scenario.content,
        startUrl: settings.websiteUrl,
        credentials: { username: settings.username, password: settings.password },
        llm,
      });
      return structuredClone(record);
    } finally {
      this.starting = false;
    }
  }

  async list(): Promise<RunRecord[]> {
    const stored = await this.repository.list();
    return stored.map((record) => (this.active?.record.id === record.id ? this.active.record : record));
  }

  async get(id: string): Promise<RunRecord> {
    if (this.active?.record.id === id) {
      return structuredClone(this.active.record);
    }
    return this.repository.get(id);
  }

  cancel(id: string): RunRecord {
    if (this.active?.record.id !== id) {
      throw new NotFoundException(`Run ${id} is not in progress`);
    }
    this.active.controller.abort();
    this.log({ kind: 'info', message: 'Cancellation requested' });
    return structuredClone(this.active.record);
  }

  /** Deletes every finished run and its screenshots. The active run is kept. */
  async clean(): Promise<{ deleted: number }> {
    return { deleted: await this.repository.removeAll(this.active?.record.id) };
  }

  /** Live frame of the active run, or undefined when there is none yet. */
  liveFrame(id: string): Buffer | undefined {
    return this.active?.record.id === id ? this.active.frame : undefined;
  }

  readScreenshot(id: string, file: string): Promise<Buffer | undefined> {
    return this.repository.readScreenshot(id, file);
  }

  /**
   * Server-sent events for a run: replays the stored log, then streams new events
   * until the run finishes. Active runs are subscribed synchronously so no event is lost.
   */
  streamEvents(id: string): Observable<MessageEvent> {
    return new Observable<MessageEvent>((subscriber) => {
      let subscription: Subscription | undefined;
      const toMessage = (event: RunEvent): MessageEvent =>
        ({ data: event, type: event.kind, id: String(event.seq) }) as MessageEvent;

      if (this.active?.record.id === id) {
        const active = this.active;
        for (const event of active.record.events) {
          subscriber.next(toMessage(event));
        }
        subscription = active.events.subscribe({
          next: (event) => subscriber.next(toMessage(event)),
          complete: () => subscriber.complete(),
        });
      } else {
        this.repository.tryGet(id).then(
          (record) => {
            if (!record) {
              subscriber.error(new NotFoundException(`Run ${id} not found`));
              return;
            }
            for (const event of record.events) {
              subscriber.next(toMessage(event));
            }
            subscriber.complete();
          },
          (error: unknown) => subscriber.error(error),
        );
      }
      return () => subscription?.unsubscribe();
    });
  }

  private log(event: AgentEvent | { kind: RunEvent['kind']; message: string; data?: Record<string, unknown> }): void {
    const active = this.active;
    if (!active) {
      return;
    }
    active.lastSeq += 1;
    const entry: RunEvent = {
      seq: active.lastSeq,
      at: new Date().toISOString(),
      kind: event.kind,
      message: event.message,
      data: event.data,
    };
    const { events } = active.record;
    events.push(entry);
    if (events.length > MAX_STORED_EVENTS) {
      events.splice(0, events.length - MAX_STORED_EVENTS);
    }
    active.events.next(entry);
    this.persistInBackground(active.record);
  }

  private async execute(active: ActiveRun, input: Parameters<RunExecutor['execute']>[1]): Promise<void> {
    let outcome: AgentResult | undefined;
    let failure: string | undefined;
    try {
      outcome = await this.executor.execute(this.handleFor(active), input);
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
      this.logger.error(`Run ${active.record.id} failed: ${failure}`);
    }

    const { record } = active;
    record.finishedAt = new Date().toISOString();
    if (outcome) {
      record.status = outcome.status;
      record.summary = outcome.summary;
      record.iterations = outcome.iterations;
      record.steps = outcome.steps;
    } else {
      record.status = 'error';
      record.error = failure;
    }
    this.log({ kind: 'finish', message: `Run ${record.status}`, data: { status: record.status } });

    await this.repository.save(record).catch((error: unknown) => {
      this.logger.error(`Could not persist run ${record.id}: ${String(error)}`);
    });
    this.active = undefined;
    active.events.complete();
  }

  /** Binds the RunHandle to one specific active run, so late callbacks cannot leak into a newer run. */
  private handleFor(active: ActiveRun): RunHandle {
    return {
      signal: active.controller.signal,
      log: (event) => {
        if (this.active === active) this.log(event);
      },
      addScreenshot: async (image, label) => {
        const screenshot = await this.repository.saveScreenshot(active.record.id, image, label);
        active.record.screenshots.push(screenshot);
        return screenshot.file;
      },
      setFrame: (jpeg) => {
        active.frame = jpeg;
      },
    };
  }

  private persistInBackground(record: RunRecord): void {
    this.repository.save(record).catch((error: unknown) => {
      this.logger.warn(`Could not persist run ${record.id}: ${String(error)}`);
    });
  }
}
