import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { InjectRepository } from '@nestjs/typeorm';
import { Queue } from 'bullmq';
import { randomUUID } from 'crypto';
import { Repository } from 'typeorm';
import { env } from '../common/env';
import { EventStatus, WebhookEvent } from './webhook-event.entity';

export const EVENT_QUEUE = 'webhook-events';

export interface IngestResult {
  event: WebhookEvent;
  duplicate: boolean;
}

@Injectable()
export class EventsService {
  constructor(
    @InjectRepository(WebhookEvent)
    private readonly repo: Repository<WebhookEvent>,
    @InjectQueue(EVENT_QUEUE)
    private readonly queue: Queue,
  ) {}

  /**
   * Store first, process later. The unique (provider, event_id) constraint
   * is the idempotency guard: a redelivery hits the constraint, we return
   * the existing row with duplicate=true and never enqueue a second job.
   */
  async ingest(
    provider: string,
    payload: Record<string, unknown>,
  ): Promise<IngestResult> {
    const eventId = this.extractEventId(payload);
    const type = typeof payload.type === 'string' ? payload.type : null;

    const event = this.repo.create({
      provider,
      eventId,
      type,
      payload,
      status: 'received' as EventStatus,
      attempts: 0,
      lastError: null,
      processedAt: null,
    });

    let saved: WebhookEvent;
    try {
      saved = await this.repo.save(event);
    } catch (err) {
      if (this.isUniqueViolation(err)) {
        const existing = await this.repo.findOne({
          where: { provider, eventId },
        });
        if (existing) return { event: existing, duplicate: true };
      }
      throw err;
    }

    await this.enqueue(saved.id);
    return { event: saved, duplicate: false };
  }

  /**
   * One processing attempt. Called by the BullMQ worker.
   * Throws on failure so BullMQ schedules the next retry with backoff.
   * When attempts reach the max, the row is marked dead (dead-letter state)
   * and stays there until a human replays it.
   */
  async processEvent(id: string): Promise<void> {
    const event = await this.getById(id);
    if (event.status === 'processed') return; // already done, nothing to redo

    event.status = 'processing';
    event.attempts += 1;
    await this.repo.save(event);

    try {
      await this.demoDownstreamHandler(event);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      event.lastError = message;
      event.status = event.attempts >= env.maxAttempts ? 'dead' : 'failed';
      await this.repo.save(event);
      throw err;
    }

    event.status = 'processed';
    event.lastError = null;
    event.processedAt = new Date();
    await this.repo.save(event);
  }

  /** Only failed or dead events can be replayed. Resets the attempt counter. */
  async replay(id: string): Promise<WebhookEvent> {
    const event = await this.getById(id);
    if (event.status !== 'failed' && event.status !== 'dead') {
      throw new ConflictException(
        `Event ${id} is ${event.status}; only failed or dead events can be replayed`,
      );
    }
    event.status = 'received';
    event.attempts = 0;
    event.lastError = null;
    const saved = await this.repo.save(event);
    await this.enqueue(saved.id);
    return saved;
  }

  async list(opts: {
    status?: string;
    provider?: string;
    page?: number;
    limit?: number;
  }): Promise<{ data: WebhookEvent[]; total: number; page: number; limit: number }> {
    const page = Math.max(1, opts.page ?? 1);
    const limit = Math.min(100, Math.max(1, opts.limit ?? 20));
    const where: Record<string, string> = {};
    if (opts.status) where.status = opts.status;
    if (opts.provider) where.provider = opts.provider;
    const [data, total] = await this.repo.findAndCount({
      where,
      order: { createdAt: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return { data, total, page, limit };
  }

  async getById(id: string): Promise<WebhookEvent> {
    const event = await this.repo.findOne({ where: { id } });
    if (!event) throw new NotFoundException(`Event ${id} not found`);
    return event;
  }

  async metrics(): Promise<Record<EventStatus, number> & { total: number }> {
    const rows = await this.repo
      .createQueryBuilder('e')
      .select('e.status', 'status')
      .addSelect('COUNT(*)', 'count')
      .groupBy('e.status')
      .getRawMany<{ status: EventStatus; count: string }>();

    const result: Record<EventStatus, number> & { total: number } = {
      received: 0,
      processing: 0,
      processed: 0,
      failed: 0,
      dead: 0,
      total: 0,
    };
    for (const row of rows) {
      const count = Number(row.count);
      result[row.status] = count;
      result.total += count;
    }
    return result;
  }

  private async enqueue(eventDbId: string): Promise<void> {
    await this.queue.add(
      'process',
      { eventDbId },
      {
        // Unique job id per enqueue so a replay is never swallowed
        // by BullMQ job-id deduplication.
        jobId: `${eventDbId}-${randomUUID()}`,
        attempts: env.maxAttempts,
        backoff: { type: 'exponential', delay: env.retryBaseDelayMs },
        removeOnComplete: 1000,
        removeOnFail: false,
      },
    );
  }

  /**
   * Demo downstream handler. Replace with real work (update order,
   * send email, sync CRM) in a real system.
   * Set payload.simulateFailureTimes = n to fail the first n attempts,
   * which makes retries and the dead-letter path easy to demo.
   */
  private async demoDownstreamHandler(event: WebhookEvent): Promise<void> {
    const failTimes = Number(event.payload?.simulateFailureTimes ?? 0);
    if (Number.isFinite(failTimes) && event.attempts <= failTimes) {
      throw new Error(
        `Simulated downstream failure (attempt ${event.attempts} of ${env.maxAttempts})`,
      );
    }
    // Real handler would do its work here, ideally idempotently,
    // because at-least-once delivery means it can run more than once.
  }

  private extractEventId(payload: Record<string, unknown>): string {
    const raw = payload?.id ?? payload?.eventId;
    if (typeof raw !== 'string' && typeof raw !== 'number') {
      throw new BadRequestException(
        'Payload must contain an event id in "id" or "eventId"',
      );
    }
    return String(raw);
  }

  private isUniqueViolation(err: unknown): boolean {
    return (
      typeof err === 'object' &&
      err !== null &&
      (err as { code?: string }).code === '23505'
    );
  }
}
