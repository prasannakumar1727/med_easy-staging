import { createHash } from 'crypto';
import type { ThrottlerStorage } from '@nestjs/throttler';

export type RedisScriptExecutor = (
  script: string,
  keyCount: number,
  ...args: string[]
) => Promise<unknown>;

const INCREMENT_SCRIPT = `
local hits = tonumber(redis.call('GET', KEYS[1]) or '0')
local ttl = redis.call('PTTL', KEYS[1])
local blockTtl = redis.call('PTTL', KEYS[2])
if blockTtl > 0 then
  return { hits, math.max(0, math.ceil(ttl / 1000)), 1, math.ceil(blockTtl / 1000) }
end
if ttl <= 0 then
  hits = 1
  redis.call('SET', KEYS[1], hits, 'PX', ARGV[1])
else
  hits = redis.call('INCR', KEYS[1])
end
ttl = redis.call('PTTL', KEYS[1])
local blocked = 0
local blockTtlRemaining = 0
if hits > tonumber(ARGV[2]) then
  redis.call('SET', KEYS[2], '1', 'PX', ARGV[3])
  blocked = 1
  blockTtlRemaining = tonumber(ARGV[3])
end
return { hits, math.max(0, math.ceil(ttl / 1000)), blocked, math.ceil(blockTtlRemaining / 1000) }
`;

export class RedisThrottlerStorage implements ThrottlerStorage {
  constructor(
    private readonly execute: RedisScriptExecutor,
    private readonly namespace: string,
  ) {}

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ) {
    if (
      ![ttl, limit, blockDuration].every(Number.isSafeInteger) ||
      ttl < 1 ||
      limit < 1 ||
      blockDuration < 1
    )
      throw new RangeError('Rate limit TTL, limit, and block duration must be positive integers');

    const digest = createHash('sha256').update(`${throttlerName}:${key}`).digest('hex');
    const redisKeys = `${this.namespace}:{${digest}}`;
    const result = await this.execute(
      INCREMENT_SCRIPT,
      2,
      `${redisKeys}:hits`,
      `${redisKeys}:block`,
      String(ttl),
      String(limit),
      String(blockDuration),
    );
    if (!Array.isArray(result) || result.length !== 4)
      throw new Error('Redis rate-limit storage returned an invalid response');
    const [totalHits, timeToExpire, blocked, timeToBlockExpire] = result.map(Number);
    if (![totalHits, timeToExpire, blocked, timeToBlockExpire].every(Number.isFinite))
      throw new Error('Redis rate-limit storage returned non-numeric data');
    return {
      totalHits,
      timeToExpire,
      isBlocked: blocked === 1,
      timeToBlockExpire,
    };
  }
}
