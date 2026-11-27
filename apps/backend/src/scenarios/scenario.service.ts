import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import { APP_CONFIG, type AppConfig } from '../config/app-config';

export interface ScenarioSummary {
  id: string;
  title: string;
  fileName: string;
  importedAt: string;
  /** Absolute path of the Markdown file the scenario was imported from. */
  sourcePath?: string;
}

export interface Scenario extends ScenarioSummary {
  content: string;
}

interface ScenarioSource {
  path?: string;
  fileName: string;
  content: string;
}

const MAX_SCENARIO_BYTES = 100_000;
const ID_PATTERN = /^[\w-]+$/;

@Injectable()
export class ScenarioService {
  private readonly dir: string;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.dir = join(config.dataDir, 'scenarios');
  }

  async list(): Promise<ScenarioSummary[]> {
    await mkdir(this.dir, { recursive: true });
    const files = (await readdir(this.dir)).filter((name) => name.endsWith('.json'));
    const scenarios = await Promise.all(files.map((name) => this.readRecord(join(this.dir, name))));
    return scenarios
      .map(({ content: _content, ...summary }) => summary)
      .sort((a, b) => b.importedAt.localeCompare(a.importedAt));
  }

  async get(id: string): Promise<Scenario> {
    if (!ID_PATTERN.test(id)) {
      throw new BadRequestException('Invalid scenario id');
    }
    try {
      return await this.readRecord(join(this.dir, `${id}.json`));
    } catch {
      throw new NotFoundException(`Scenario ${id} not found`);
    }
  }

  async importFile(path: string): Promise<Scenario> {
    const source = await this.readSource(path);
    const scenario = this.toScenario(randomUUID(), source);
    await this.write(scenario);
    return scenario;
  }

  async reimport(id: string): Promise<Scenario> {
    const existing = await this.get(id);
    if (!existing.sourcePath) {
      throw new BadRequestException('This scenario has no source file to re-import from');
    }
    const source = await this.readSource(existing.sourcePath);
    const scenario = this.toScenario(id, source);
    await this.write(scenario);
    return scenario;
  }

  async updateContent(id: string, content: string): Promise<Scenario> {
    const existing = await this.get(id);
    const scenario = this.toScenario(id, { path: existing.sourcePath, fileName: existing.fileName, content });
    await this.write(scenario);
    return scenario;
  }

  async remove(id: string): Promise<void> {
    await this.get(id);
    await rm(join(this.dir, `${id}.json`));
  }

  private async readSource(path: string): Promise<ScenarioSource> {
    const absolute = resolve(path.trim());
    if (!path.trim()) {
      throw new BadRequestException('Scenario file path is empty');
    }
    if (extname(absolute).toLowerCase() !== '.md') {
      throw new BadRequestException('Scenario file must be a .md file');
    }
    let content: string;
    try {
      content = await readFile(absolute, 'utf8');
    } catch {
      throw new BadRequestException(`Cannot read scenario file ${absolute}`);
    }
    return { path: absolute, fileName: basename(absolute), content };
  }

  private toScenario(id: string, source: ScenarioSource): Scenario {
    const content = source.content.trim();
    if (!content) {
      throw new BadRequestException('Scenario content is empty');
    }
    if (Buffer.byteLength(content, 'utf8') > MAX_SCENARIO_BYTES) {
      throw new BadRequestException(`Scenario exceeds ${MAX_SCENARIO_BYTES} bytes`);
    }
    const fileName = source.fileName.replace(/[^\w.\- ]/g, '_');
    return {
      id,
      title: this.extractTitle(content) ?? fileName.replace(/\.md$/i, ''),
      fileName,
      sourcePath: source.path,
      importedAt: new Date().toISOString(),
      content,
    };
  }

  private async write(scenario: Scenario): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    await writeFile(join(this.dir, `${scenario.id}.json`), JSON.stringify(scenario, null, 2));
  }

  private extractTitle(markdown: string): string | undefined {
    return markdown.match(/^#\s+(.+)$/m)?.[1]?.trim();
  }

  private async readRecord(path: string): Promise<Scenario> {
    return JSON.parse(await readFile(path, 'utf8')) as Scenario;
  }
}
