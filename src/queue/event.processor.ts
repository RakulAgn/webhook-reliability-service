import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { EVENT_QUEUE, EventsService } from '../events/events.service';

@Processor(EVENT_QUEUE)
export class EventProcessor extends WorkerHost {
  private readonly logger = new Logger(EventProcessor.name);

  constructor(private readonly events: EventsService) {
    super();
  }

  async process(job: Job<{ eventDbId: string }>): Promise<void> {
    const { eventDbId } = job.data;
    this.logger.log(
      `Processing event ${eventDbId} (job attempt ${job.attemptsMade + 1})`,
    );
    // Throws on failure so BullMQ applies exponential backoff and retries.
    await this.events.processEvent(eventDbId);
  }
}
