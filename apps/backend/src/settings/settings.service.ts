import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { APP_CONFIG, type AppConfig } from '../config/app-config';

export interface PublicSettings {
  websiteUrl: string;
  username: string;
  hasPassword: boolean;
}

/** Settings used by a run. Never exposed through the API. */
export interface ResolvedSettings {
  websiteUrl: string;
  username: string;
  password: string;
}

interface StoredSettings {
  websiteUrl?: string;
  username?: string;
  password?: string;
}

const updateSchema = z.object({
  websiteUrl: z
    .string()
    .url()
    .refine((value) => /^https?:\/\//.test(value), 'Website URL must use http or https'),
  username: z.string().max(200),
  /** Omit to keep the stored password; an empty string clears it. */
  password: z.string().max(200).optional(),
});

@Injectable()
export class SettingsService {
  private readonly filePath: string;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {
    this.filePath = join(config.dataDir, 'settings.json');
  }

  async getPublic(): Promise<PublicSettings> {
    const resolved = await this.getResolved();
    return {
      websiteUrl: resolved.websiteUrl,
      username: resolved.username,
      hasPassword: resolved.password.length > 0,
    };
  }

  async getResolved(): Promise<ResolvedSettings> {
    const stored = await this.readStored();
    return {
      websiteUrl: stored.websiteUrl ?? this.config.defaults.websiteUrl ?? '',
      username: stored.username ?? this.config.defaults.username ?? '',
      password: stored.password ?? this.config.defaults.password ?? '',
    };
  }

  async update(body: unknown): Promise<PublicSettings> {
    const parsed = updateSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((issue) => issue.message).join('; '));
    }
    const current = await this.getResolved();
    const next: StoredSettings = {
      websiteUrl: parsed.data.websiteUrl,
      username: parsed.data.username,
      password: parsed.data.password ?? current.password,
    };
    await mkdir(this.config.dataDir, { recursive: true });
    await writeFile(this.filePath, JSON.stringify(next, null, 2), { mode: 0o600 });
    return this.getPublic();
  }

  private async readStored(): Promise<StoredSettings> {
    try {
      return JSON.parse(await readFile(this.filePath, 'utf8')) as StoredSettings;
    } catch {
      return {};
    }
  }
}
