#!/usr/bin/env node
// Demo helper: prints a curl command with a valid x-signature header.
// Usage: node scripts/sign.js '{"id":"evt_1","type":"order.paid"}' [provider]
const { createHmac } = require('crypto');

const body = process.argv[2] ?? '{"id":"evt_1","type":"order.paid"}';
const provider = process.argv[3] ?? 'stripe';
const secret = process.env.WEBHOOK_SECRET ?? 'demo-secret-change-me';
const signature =
  'sha256=' + createHmac('sha256', secret).update(body).digest('hex');

console.log(
  `curl -s -X POST http://localhost:3000/webhooks/${provider} \\\n` +
    `  -H 'content-type: application/json' \\\n` +
    `  -H 'x-signature: ${signature}' \\\n` +
    `  -d '${body}'`,
);
