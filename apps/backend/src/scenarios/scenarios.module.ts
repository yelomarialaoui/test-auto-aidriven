import { Module } from '@nestjs/common';
import { ScenariosController } from './scenarios.controller';
import { ScenarioService } from './scenario.service';

@Module({
  controllers: [ScenariosController],
  providers: [ScenarioService],
  exports: [ScenarioService],
})
export class ScenariosModule {}
