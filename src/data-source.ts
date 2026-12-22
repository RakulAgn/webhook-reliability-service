import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { env } from './common/env';
import { WebhookEvent } from './events/webhook-event.entity';
import { CreateWebhookEvents1700000000000 } from './migrations/1700000000000-CreateWebhookEvents';

export default new DataSource({
  type: 'postgres',
  url: env.databaseUrl,
  entities: [WebhookEvent],
  migrations: [CreateWebhookEvents1700000000000],
  synchronize: false,
});
