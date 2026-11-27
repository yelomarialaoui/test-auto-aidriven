import { Injectable, Logger, NotFoundException, Inject } from '@nestjs/common';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { APP_CONFIG, type AppConfig } from '../config/app-config';
import type { RunRecord, RunScreenshot } from './run.types';

const RUN_ID_PATTERN = /^[0-9a-fA-F-]{36}$/;
const SCREENSHOT_FILE_PATTERN = /^[\w.-]+\.jpg$/;

/** Persists runs as <dataDir>/runs/<id>/run.json with screenshots alongside. */
@Injectable()
export class RunRepository {
  private readonly logger = new Logger(RunRepository.name);
  private readonly root: string;
  /** Serialises writes per run so concurrent saves cannot interleave. */
  private readonly writeChains = new Map<string, Promise<void>>();

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.root = join(config.dataDir, 'runs');
  }

  runDir(id: string): string {
    return join(this.root, id);
  }

  async save(record: RunRecord): Promise<void> {
    const previous = this.writeChains.get(record.id) ?? Promise.resolve();
    const next = previous
      .catch(() => undefined)
      .then(async () => {
        const dir = this.runDir(record.id);
        await mkdir(dir, { recursive: true });
        const target = join(dir, 'run.json');
        const tmp = `${target}.tmp`;
        await writeFile(tmp, JSON.stringify(record, null, 2), 'utf8');
        await rename(tmp, target);
      });
    this.writeChains.set(record.id, next);
    await next;
  }

  async get(id: string): Promise<RunRecord> {
    const record = await this.tryGet(id);
    if (!record) {
      throw new NotFoundException(`Run ${id} not found`);
    }
    return record;
  }

  async tryGet(id: string): Promise<RunRecord | undefined> {
    if (!RUN_ID_PATTERN.test(id)) {
      return undefined;
    }
    try {
      return JSON.parse(await readFile(join(this.runDir(id), 'run.json'), 'utf8')) as RunRecord;
    } catch {
      return undefined;
    }
  }

  async list(): Promise<RunRecord[]> {
    let entries: string[];
    try {
      entries = await readdir(this.root);
    } catch {
      return [];
    }
    const records = await Promise.all(entries.map((entry) => this.tryGet(entry)));
    return records
      .filter((record): record is RunRecord => Boolean(record))
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  async saveScreenshot(id: string, image: Buffer, label: string): Promise<RunScreenshot> {
    const dir = join(this.runDir(id), 'screenshots');
    await mkdir(dir, { recursive: true });
    const safeLabel = label.replace(/[^\w-]+/g, '-').slice(0, 40) || 'screenshot';
    const file = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${safeLabel}.jpg`;
    await writeFile(join(dir, file), image);
    return { file, label, createdAt: new Date().toISOString() };
  }

  async readScreenshot(id: string, file: string): Promise<Buffer | undefined> {
    if (!RUN_ID_PATTERN.test(id) || !SCREENSHOT_FILE_PATTERN.test(file)) {
      return undefined;
    }
    try {
      return await readFile(join(this.runDir(id), 'screenshots', file));
    } catch {
      return undefined;
    }
  }

  /** Removes every run directory except `keepId`. Returns the number of runs removed. */
  async removeAll(keepId?: string): Promise<number> {
    let entries: string[];
    try {
      entries = await readdir(this.root);
    } catch {
      return 0;
    }
    const removable = entries.filter((entry) => RUN_ID_PATTERN.test(entry) && entry !== keepId);
    await Promise.all(removable.map((id) => rm(this.runDir(id), { recursive: true, force: true })));
    return removable.length;
  }

  /** Runs still marked running after a restart were interrupted; they cannot be resumed. */
  async markInterruptedRuns(): Promise<void> {
    for (const record of await this.list()) {
      if (record.status === 'running') {
        const finishedAt = new Date().toISOString();
        this.logger.warn(`Marking interrupted run ${record.id} as error`);
        await this.save({
          ...record,
          status: 'error',
          error: 'The backend restarted while this run was in progress.',
          finishedAt,
        });
      }
    }
  }
}
