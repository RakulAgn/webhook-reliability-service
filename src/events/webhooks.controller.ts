import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Param,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { Request } from 'express';
import { env } from '../common/env';
import { EventsService } from './events.service';
import { SignatureService } from './signature.service';

@Controller('webhooks')
export class WebhooksController {
  constructor(
    private readonly events: EventsService,
    private readonly signatures: SignatureService,
  ) {}

  @Post(':provider')
  @HttpCode(200)
  async receive(
    @Param('provider') provider: string,
    @Headers('x-signature') signature: string | undefined,
    @Req() req: Request & { rawBody?: Buffer },
    @Body() body: Record<string, unknown>,
  ) {
    const ok = this.signatures.verify(req.rawBody, signature, env.webhookSecret);
    if (!ok) throw new UnauthorizedException('Invalid signature');

    const { event, duplicate } = await this.events.ingest(provider, body ?? {});
    return {
      received: true,
      duplicate,
      id: event.id,
      provider: event.provider,
      eventId: event.eventId,
      status: event.status,
    };
  }
}
