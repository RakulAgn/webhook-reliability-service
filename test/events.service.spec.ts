import { ConflictException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { EventsService } from '../src/events/events.service';
import { WebhookEvent } from '../src/events/webhook-event.entity';

/** In-memory stand-in for the TypeORM repository, enforcing the unique key. */
class FakeRepo {
  rows: WebhookEvent[] = [];

  create(data: Partial<WebhookEvent>): WebhookEvent {
    return { ...data } as WebhookEvent;
  }

  async save(event: WebhookEvent): Promise<WebhookEvent> {
    const clash = this.rows.find(
      (r) =>
        r.provider === event.provider &&
        r.eventId === event.eventId &&
        r.id !== event.id,
    );
    if (clash) {
      const err = new Error('duplicate key') as Error & { code: string };
      err.code = '23505';
      throw err;
    }
    if (!event.id) {
      event.id = randomUUID();
      event.createdAt = new Date();
      event.updatedAt = new Date();
      this.rows.push(event);
    } else {
      const idx = this.rows.findIndex((r) => r.id === event.id);
      if (idx >= 0) this.rows[idx] = event;
      else this.rows.push(event);
    }
    return event;
  }

  async findOne({ where }: { where: Partial<WebhookEvent> }) {
    return (
      this.rows.find((r) =>
        Object.entries(where).every(
          ([k, v]) => (r as unknown as Record<string, unknown>)[k] === v,
        ),
      ) ?? null
    );
  }
}

function makeService() {
  const repo = new FakeRepo();
  const queue = { add: jest.fn().mockResolvedValue(undefined) };
  const service = new EventsService(repo as never, queue as never);
  return { repo, queue, service };
}

describe('EventsService idempotency', () => {
  it('stores a new event and enqueues it once', async () => {
    const { service, queue } = makeService();
    const result = await service.ingest('stripe', { id: 'evt_1', type: 'order.paid' });
    expect(result.duplicate).toBe(false);
    expect(result.event.status).toBe('received');
    expect(queue.add).toHaveBeenCalledTimes(1);
  });

  it('duplicate delivery returns duplicate=true and does not re-enqueue', async () => {
    const { service, queue, repo } = makeService();
    await service.ingest('stripe', { id: 'evt_1' });
    const second = await service.ingest('stripe', { id: 'evt_1' });
    expect(second.duplicate).toBe(true);
    expect(repo.rows).toHaveLength(1);
    expect(queue.add).toHaveBeenCalledTimes(1);
  });

  it('same event id from a different provider is not a duplicate', async () => {
    const { service, repo } = makeService();
    await service.ingest('stripe', { id: 'evt_1' });
    const other = await service.ingest('shopify', { id: 'evt_1' });
    expect(other.duplicate).toBe(false);
    expect(repo.rows).toHaveLength(2);
  });

  it('rejects payloads without an event id', async () => {
    const { service } = makeService();
    await expect(service.ingest('stripe', { type: 'x' })).rejects.toThrow(
      /event id/,
    );
  });
});

describe('EventsService processing, retries and dead-letter', () => {
  it('marks a clean event processed', async () => {
    const { service } = makeService();
    const { event } = await service.ingest('stripe', { id: 'evt_ok' });
    await service.processEvent(event.id);
    const after = await service.getById(event.id);
    expect(after.status).toBe('processed');
    expect(after.attempts).toBe(1);
    expect(after.processedAt).not.toBeNull();
  });

  it('fails, retries, then succeeds when downstream recovers', async () => {
    const { service } = makeService();
    const { event } = await service.ingest('stripe', {
      id: 'evt_flaky',
      simulateFailureTimes: 2,
    });
    await expect(service.processEvent(event.id)).rejects.toThrow(/Simulated/);
    expect((await service.getById(event.id)).status).toBe('failed');
    await expect(service.processEvent(event.id)).rejects.toThrow(/Simulated/);
    await service.processEvent(event.id);
    const after = await service.getById(event.id);
    expect(after.status).toBe('processed');
    expect(after.attempts).toBe(3);
  });

  it('moves to dead after max attempts and records the error', async () => {
    const { service } = makeService();
    const { event } = await service.ingest('stripe', {
      id: 'evt_dead',
      simulateFailureTimes: 99,
    });
    for (let i = 0; i < 3; i++) {
      await expect(service.processEvent(event.id)).rejects.toThrow();
    }
    const after = await service.getById(event.id);
    expect(after.status).toBe('dead');
    expect(after.attempts).toBe(3);
    expect(after.lastError).toMatch(/Simulated downstream failure/);
  });

  it('does not reprocess an already processed event', async () => {
    const { service } = makeService();
    const { event } = await service.ingest('stripe', { id: 'evt_done' });
    await service.processEvent(event.id);
    await service.processEvent(event.id);
    expect((await service.getById(event.id)).attempts).toBe(1);
  });
});

describe('EventsService replay', () => {
  it('replays a dead event: resets attempts and enqueues again', async () => {
    const { service, queue } = makeService();
    const { event } = await service.ingest('stripe', {
      id: 'evt_replay',
      simulateFailureTimes: 99,
    });
    for (let i = 0; i < 3; i++) {
      await expect(service.processEvent(event.id)).rejects.toThrow();
    }
    // Downstream is fixed now; clear the failure simulation.
    const stored = await service.getById(event.id);
    stored.payload = { id: 'evt_replay' };

    const replayed = await service.replay(event.id);
    expect(replayed.status).toBe('received');
    expect(replayed.attempts).toBe(0);
    expect(replayed.lastError).toBeNull();
    expect(queue.add).toHaveBeenCalledTimes(2); // ingest + replay

    await service.processEvent(event.id);
    expect((await service.getById(event.id)).status).toBe('processed');
  });

  it('refuses to replay processed or received events', async () => {
    const { service } = makeService();
    const { event } = await service.ingest('stripe', { id: 'evt_no_replay' });
    await expect(service.replay(event.id)).rejects.toBeInstanceOf(
      ConflictException,
    );
    await service.processEvent(event.id);
    await expect(service.replay(event.id)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });
});
