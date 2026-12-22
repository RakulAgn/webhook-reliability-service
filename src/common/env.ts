export const env = {
  port: Number(process.env.PORT ?? 3000),
  databaseUrl:
    process.env.DATABASE_URL ??
    'postgres://webhooks:webhooks@localhost:5432/webhooks',
  redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
  webhookSecret: process.env.WEBHOOK_SECRET ?? 'demo-secret-change-me',
  maxAttempts: Number(process.env.MAX_ATTEMPTS ?? 3),
  retryBaseDelayMs: Number(process.env.RETRY_BASE_DELAY_MS ?? 1000),
};

export function parseRedisUrl(url: string): { host: string; port: number; password?: string } {
  const parsed = new URL(url);
  return {
    host: parsed.hostname,
    port: Number(parsed.port || 6379),
    password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
  };
}
