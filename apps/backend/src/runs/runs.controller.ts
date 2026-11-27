import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Res,
  Sse,
  StreamableFile,
  MessageEvent,
} from '@nestjs/common';
import type { Response } from 'express';
import type { Observable } from 'rxjs';
import { RunsService } from './runs.service';

@Controller('runs')
export class RunsController {
  constructor(private readonly runs: RunsService) {}

  @Get()
  list() {
    return this.runs.list();
  }

  @Post()
  start(@Body() body: { scenarioId?: unknown }) {
    if (typeof body?.scenarioId !== 'string' || body.scenarioId.length === 0) {
      throw new BadRequestException('scenarioId is required');
    }
    return this.runs.start(body.scenarioId);
  }

  @Delete()
  clean() {
    return this.runs.clean();
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.runs.get(id);
  }

  @Post(':id/cancel')
  @HttpCode(202)
  cancel(@Param('id') id: string) {
    return this.runs.cancel(id);
  }

  @Sse(':id/events')
  events(@Param('id') id: string): Observable<MessageEvent> {
    return this.runs.streamEvents(id);
  }

  @Get(':id/live.jpg')
  async liveFrame(@Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    const frame = this.runs.liveFrame(id);
    if (!frame) {
      throw new NotFoundException('No live frame available');
    }
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(frame, { type: 'image/jpeg' });
  }

  @Get(':id/screenshots/:file')
  async screenshot(@Param('id') id: string, @Param('file') file: string) {
    const image = await this.runs.readScreenshot(id, file);
    if (!image) {
      throw new NotFoundException('Screenshot not found');
    }
    return new StreamableFile(image, { type: 'image/jpeg' });
  }
}
