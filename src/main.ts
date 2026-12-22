import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { env } from './common/env';

async function bootstrap() {
  // rawBody is required for HMAC verification over the exact bytes received.
  const app = await NestFactory.create(AppModule, { rawBody: true });
  await app.listen(env.port);
  new Logger('Bootstrap').log(`Listening on http://localhost:${env.port}`);
}

void bootstrap();
