# Webhook Reliability Service

A small NestJS service that receives webhooks the way production systems
have to: verify the signature, store the event first, process it in a
queue, retry with backoff when downstream fails, park hopeless events in
a dead-letter state, and let a human replay them later.

This is a demo/showcase project with a simulated downstream handler.
The patterns are the real ones used for payment, Shopify, TikTok Shop
and CRM integrations. No real provider data is used anywhere.

## The problem

Webhook providers deliver **at least once**, not exactly once. The same
event arrives twice. Your server is down for a minute and the provider
retries. Your database write succeeds but the email send fails. If the
handler just does the work inline and hopes, you get duplicate orders,
lost payments and no record of what happened.

The fix is boring and reliable:

1. Verify the request really came from the provider (HMAC signature).
2. Store the raw event before doing any work.
3. Make the store idempotent, so redelivery is harmless.
4. Process in a background queue with retries and backoff.
5. After max attempts, mark the event dead instead of losing it.
6. Keep an audit trail and a replay button for when downstream is fixed.

## Architecture

```mermaid
flowchart LR
    P[Provider<br/>Stripe / Shopify / TikTok Shop] -->|POST /webhooks/:provider<br/>x-signature HMAC| API[NestJS API]
    API -->|verify signature<br/>timing-safe compare| API
    API -->|insert raw event<br/>unique provider + event_id| DB[(PostgreSQL<br/>webhook_events)]
    API -->|duplicate? return 200<br/>duplicate: true, no enqueue| P
    API -->|enqueue job| Q[BullMQ queue<br/>Redis]
    Q --> W[Worker]
    W -->|attempt, backoff retry| H[Downstream handler<br/>demo: can simulate failure]
    W -->|success| DB
    W -->|max attempts| DL[status = dead<br/>dead-letter state]
    DL -->|POST /events/:id/replay| Q
    API -->|GET /events, /metrics, /health| U[Operator]
```

## How the pieces work

### Signature verification

`x-signature: sha256=<hex HMAC-SHA256 of the raw request body>`, checked
with `crypto.timingSafeEqual`. Verification runs over the **raw bytes**,
not re-serialised JSON, because key order and whitespace changes would
break the HMAC. Bad signature returns `401` and nothing is stored.

### Idempotency

The table has `UNIQUE (provider, event_id)`. First delivery inserts the
row and enqueues one job. A redelivery hits the unique constraint; the
service returns `200 { "duplicate": true }` with the existing event and
does **not** enqueue again. The same event id from a different provider
is a different event, which is why the key is composite.

### Retries and dead-letter

The BullMQ worker processes one attempt at a time. On failure the row is
marked `failed` with the error message, and the job is retried with
exponential backoff (`RETRY_BASE_DELAY_MS`, doubling each time). After
`MAX_ATTEMPTS` (default 3) the row becomes `dead` and stays visible in
`/events?status=dead` and `/metrics` instead of disappearing.

Event status flow:
`received -> processing -> processed`, or
`received -> processing -> failed -> processing -> ... -> dead`.

### Replay

`POST /events/:id/replay` works only for `failed` or `dead` events. It
resets attempts to 0, clears the last error, sets status back to
`received` and enqueues a fresh job. Replaying a `processed` event
returns `409`, because re-running completed work is how duplicates
happen.

### Demo downstream handler

The handler is simulated. Add `"simulateFailureTimes": n` to the payload
and the first `n` attempts throw, so you can watch retries, recovery
and the dead-letter path without breaking anything real.

## Quick start

With Docker (Postgres + Redis + app):

```bash
docker compose up --build
```

The app runs its TypeORM migration on boot for demo convenience and
listens on http://localhost:3000.

Without Docker, bring your own Postgres and Redis:

```bash
cp .env.example .env   # adjust DATABASE_URL / REDIS_URL / WEBHOOK_SECRET
npm install
npm run migration:run
npm run start:dev
```

Run tests and typecheck:

```bash
npm test
npm run typecheck
npm run build
```

## Demo walkthrough

A helper prints a correctly signed curl command:

```bash
node scripts/sign.js '{"id":"evt_1","type":"order.paid","amount":4999}'
```

**1. Valid event** - run the printed curl. Response:

```json
{ "received": true, "duplicate": false, "status": "received", "...": "..." }
```

**2. Duplicate delivery** - run the exact same curl again:

```json
{ "received": true, "duplicate": true, "status": "processed", "...": "..." }
```

No second job, no double processing.

**3. Flaky downstream that recovers** - fails twice, succeeds on attempt 3:

```bash
node scripts/sign.js '{"id":"evt_flaky","type":"order.paid","simulateFailureTimes":2}'
# run the printed curl, wait a few seconds, then:
curl -s 'http://localhost:3000/events?provider=stripe'
```

Status ends at `processed` with `attempts: 3`.

**4. Dead-letter** - fails every attempt:

```bash
node scripts/sign.js '{"id":"evt_dead","type":"order.paid","simulateFailureTimes":99}'
# run the printed curl, wait for retries to exhaust, then:
curl -s 'http://localhost:3000/events?status=dead'
curl -s http://localhost:3000/metrics
```

**5. Replay** - after "fixing downstream" (in the demo, the stored
payload still simulates failure, so use a flaky event or edit the row;
in a real system you fix the downstream bug first):

```bash
curl -s -X POST http://localhost:3000/events/<event-uuid>/replay
```

**6. Bad signature** - tamper with the body after signing and you get
`401 Invalid signature`, nothing stored.

## API

| Method | Path | Description |
|---|---|---|
| POST | `/webhooks/:provider` | Receive an event. Requires `x-signature`. Body must contain `id` or `eventId`. Returns `duplicate: true` on redelivery. |
| GET | `/events` | List events. Filters: `status`, `provider`. Pagination: `page`, `limit` (max 100). |
| GET | `/events/:id` | One event with payload, attempts, last error, timestamps. |
| POST | `/events/:id/replay` | Replay a `failed` or `dead` event. `409` otherwise. |
| GET | `/metrics` | Counts by status plus total. |
| GET | `/health` | Liveness plus database check. |

## Tradeoffs

- **Store-then-process adds a table and a queue.** Worth it: the webhook
  endpoint stays fast, provider timeouts stop mattering, and every event
  is auditable. For a toy integration with no money attached, inline
  processing is fine.
- **At-least-once, not exactly-once.** The queue can redeliver a job if
  a worker dies mid-attempt. The downstream handler still needs to be
  idempotent for its own side effects. This service guarantees one
  stored event and one enqueue per delivery; it cannot make an external
  API call exactly-once.
- **One shared secret in the demo.** Production needs one secret per
  provider (ideally per tenant), rotation support, and a timestamp
  tolerance window to block replay attacks.
- **Dead-letter is a status, not a separate queue.** Simpler to query
  and replay from one table. At high volume a separate DLQ with its own
  retention and alerting makes more sense.
- **Migrations run on boot in the demo** so `docker compose up` just
  works. In production, run migrations as a release step before new
  code serves traffic.

## Production hardening checklist

- Per-provider secrets in a secrets manager, signature timestamp window
- Rate limiting and payload size limits on the webhook endpoint
- Alerting on dead events and queue depth, not just logs
- Structured logging with event id correlation, tracing across the queue
- Retention/archival policy for old processed events
- Separate worker deployment so API and processing scale independently
- Admin auth on `/events`, `/replay` and `/metrics`
- Load test the duplicate path; it is the hot path during provider retries

## Stack

NestJS + TypeScript, PostgreSQL with TypeORM entities and a migration,
Redis + BullMQ for the queue, Jest unit tests for signature
verification, idempotency, retry/dead-letter transitions and replay
eligibility.

## License

MIT
