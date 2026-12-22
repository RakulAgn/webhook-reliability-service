import { Controller, Get, Param, Post, Query } from '@nestjs/common';
import { EventsService } from './events.service';

@Controller()
export class EventsController {
  constructor(private readonly events: EventsService) {}

  @Get('events')
  list(
    @Query('status') status?: string,
    @Query('provider') provider?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.events.list({
      status,
      provider,
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Get('events/:id')
  get(@Param('id') id: string) {
    return this.events.getById(id);
  }

  @Post('events/:id/replay')
  async replay(@Param('id') id: string) {
    const event = await this.events.replay(id);
    return { replayed: true, id: event.id, status: event.status };
  }

  @Get('metrics')
  metrics() {
    return this.events.metrics();
  }
}
