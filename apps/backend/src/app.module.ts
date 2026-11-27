import { Controller, Get, Module } from '@nestjs/common';
import { ConfigModule } from './config/config.module';
import { RunsModule } from './runs/runs.module';
import { ScenariosModule } from './scenarios/scenarios.module';
import { SettingsModule } from './settings/settings.module';

@Controller('health')
class HealthController {
  @Get()
  check() {
    return { status: 'ok' };
  }
}

@Module({
  imports: [ConfigModule, SettingsModule, ScenariosModule, RunsModule],
  controllers: [HealthController],
})
export class AppModule {}
