import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { ScenarioService } from './scenario.service';

@Controller('scenarios')
export class ScenariosController {
  constructor(private readonly scenarios: ScenarioService) {}

  @Get()
  list() {
    return this.scenarios.list();
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.scenarios.get(id);
  }

  @Post()
  importFile(@Body() body: { path?: unknown }) {
    return this.scenarios.importFile(typeof body?.path === 'string' ? body.path : '');
  }

  @Post(':id/reimport')
  reimport(@Param('id') id: string) {
    return this.scenarios.reimport(id);
  }

  @Put(':id')
  updateContent(@Param('id') id: string, @Body() body: { content?: unknown }) {
    return this.scenarios.updateContent(id, typeof body?.content === 'string' ? body.content : '');
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id') id: string): Promise<void> {
    await this.scenarios.remove(id);
  }
}
