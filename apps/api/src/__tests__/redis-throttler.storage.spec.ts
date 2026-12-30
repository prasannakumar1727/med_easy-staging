import { createHash } from 'crypto';
import {
  RedisScriptExecutor,
  RedisThrottlerStorage,
} from '../infrastructure/redis-throttler.storage';

describe('RedisThrottlerStorage', () => {
  it('uses the same atomic Redis keys across API instances without storing client keys in plain text', async () => {
    const calls: { script: string; keyCount: number; args: string[] }[] = [];
    const execute: RedisScriptExecutor = async (script, keyCount, ...args) => {
      calls.push({ script, keyCount, args });
      return [2, 45, 0, 0];
    };
    const first = new RedisThrottlerStorage(execute, 'medeasy:test:rate-limit');
    const second = new RedisThrottlerStorage(execute, 'medeasy:test:rate-limit');

    await Promise.all([
      first.increment('address-and-route', 60_000, 5, 60_000, 'default'),
      second.increment('address-and-route', 60_000, 5, 60_000, 'default'),
    ]);

    const digest = createHash('sha256').update('default:address-and-route').digest('hex');
    expect(calls).toHaveLength(2);
    expect(calls[0].keyCount).toBe(2);
    expect(calls[0].args.slice(0, 2)).toEqual([
      `medeasy:test:rate-limit:{${digest}}:hits`,
      `medeasy:test:rate-limit:{${digest}}:block`,
    ]);
    expect(calls[1].args.slice(0, 2)).toEqual(calls[0].args.slice(0, 2));
    expect(calls[0].args).not.toContain('address-and-route');
    expect(calls[0].script).toContain("redis.call('INCR'");
    expect(calls[0].script).toContain("redis.call('SET', KEYS[2]");
  });

  it('returns block state and rejects malformed Redis replies', async () => {
    const blockedStore = new RedisThrottlerStorage(
      async () => [6, 0, 1, 25],
      'medeasy:test:rate-limit',
    );
    await expect(blockedStore.increment('key', 60_000, 5, 60_000, 'default')).resolves.toEqual({
      totalHits: 6,
      timeToExpire: 0,
      isBlocked: true,
      timeToBlockExpire: 25,
    });

    const invalidStore = new RedisThrottlerStorage(async () => ['bad'], 'medeasy:test:rate-limit');
    await expect(invalidStore.increment('key', 60_000, 5, 60_000, 'default')).rejects.toThrow(
      /invalid response/,
    );
  });
});
