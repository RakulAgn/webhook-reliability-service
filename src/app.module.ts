import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { env, parseRedisUrl } from './common/env';
import { EventsModule } from './events/events.module';
import { WebhookEvent } from './events/webhook-event.entity';
import { HealthController } from './health/health.controller';
import { CreateWebhookEvents1700000000000 } from './migrations/1700000000000-CreateWebhookEvents';

@Module({
  imports: [
    TypeOrmModule.forRoot({
      type: 'postgres',
      url: env.databaseUrl,
      entities: [WebhookEvent],
      migrations: [CreateWebhookEvents1700000000000],
      // Demo convenience: run migrations on boot so docker compose just works.
      // In production, run migrations as a separate release step.
      migrationsRun: true,
      synchronize: false,
    }),
    BullModule.forRoot({
      connection: parseRedisUrl(env.redisUrl),
    }),
    EventsModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
