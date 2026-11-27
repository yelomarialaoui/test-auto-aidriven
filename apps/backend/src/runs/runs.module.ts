import { Module } from '@nestjs/common';
import { createLlmProvider } from '../agent/llm/create-llm-provider';
import { BrowserSessionFactory } from '../browser/browser-session';
import { APP_CONFIG, type AppConfig } from '../config/app-config';
import { ScenariosModule } from '../scenarios/scenarios.module';
import { SettingsModule } from '../settings/settings.module';
import { RunExecutor } from './run-executor';
import { RunRepository } from './run.repository';
import { LLM_PROVIDER_FACTORY, RunsService, type LlmProviderFactory } from './runs.service';
import { RunsController } from './runs.controller';

@Module({
  imports: [ScenariosModule, SettingsModule],
  controllers: [RunsController],
  providers: [
    RunsService,
    RunRepository,
    RunExecutor,
    BrowserSessionFactory,
    {
      provide: LLM_PROVIDER_FACTORY,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig): LlmProviderFactory => () => createLlmProvider({ openAi: config.openAi }),
    },
  ],
})
export class RunsModule {}
