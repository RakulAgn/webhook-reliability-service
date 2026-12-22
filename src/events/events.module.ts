import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EventProcessor } from '../queue/event.processor';
import { EVENT_QUEUE, EventsService } from './events.service';
import { EventsController } from './events.controller';
import { SignatureService } from './signature.service';
import { WebhookEvent } from './webhook-event.entity';
import { WebhooksController } from './webhooks.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([WebhookEvent]),
    BullModule.registerQueue({ name: EVENT_QUEUE }),
  ],
  controllers: [WebhooksController, EventsController],
  providers: [EventsService, SignatureService, EventProcessor],
})
export class EventsModule {}
