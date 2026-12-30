import { randomUUID } from 'crypto';
import IORedis from 'ioredis';
import {
  RedisScriptExecutor,
  RedisThrottlerStorage,
} from '../infrastructure/redis-throttler.storage';

const namespace = `medeasy:test:rate-limit-e2e:${randomUUID()}`;
const tracker = `tracker-${randomUUID()}`;
const throttlerName = 'default';

const redisUrl = process.env.REDIS_URL;
if (!redisUrl) {
  it.skip('shares atomic hit counts and expiry state across storage instances (set REDIS_URL)', () =>
    undefined);
} else {
  it('shares atomic hit counts and expiry state across separate storage instances', async () => {
    const redis = new IORedis(redisUrl, {
      connectTimeout: 1000,
      enableOfflineQueue: false,
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      retryStrategy: () => null,
    });
    try {
      await redis.connect();
      await redis.ping();
      const execute: RedisScriptExecutor = (script, keyCount, ...args) =>
        redis.eval(script, keyCount, ...args);
      const firstInstance = new RedisThrottlerStorage(execute, namespace);
      const secondInstance = new RedisThrottlerStorage(execute, namespace);
      expect((await firstInstance.increment(tracker, 200, 2, 200, throttlerName)).totalHits).toBe(
        1,
      );
      expect((await secondInstance.increment(tracker, 200, 2, 200, throttlerName)).totalHits).toBe(
        2,
      );
      expect((await firstInstance.increment(tracker, 200, 2, 200, throttlerName)).isBlocked).toBe(
        true,
      );
      expect((await secondInstance.increment(tracker, 200, 2, 200, throttlerName)).isBlocked).toBe(
        true,
      );

      await new Promise((resolve) => setTimeout(resolve, 250));
      const reset = await secondInstance.increment(tracker, 200, 2, 200, throttlerName);
      expect(reset).toMatchObject({ totalHits: 1, isBlocked: false });
    } finally {
      redis.disconnect();
    }
  });
}
