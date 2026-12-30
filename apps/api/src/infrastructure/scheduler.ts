import { Queue, Worker } from 'bullmq';
import IORedis from 'ioredis';
import { RefillsService } from '../modules/refills/refills.service';
import { OrdersService } from '../modules/orders/orders.service';

/**
 * BullMQ scheduler:
 * - Hourly idempotent chronic refill reminder tick
 * - 15-minute idempotent stale PENDING_PAYMENT order expiry & stock release job
 */
export async function startScheduler(
  redisUrl: string,
  refills: RefillsService,
  orders?: OrdersService,
  stalePaymentMinutes = 30,
) {
  const connection = new IORedis(redisUrl, { maxRetriesPerRequest: null });
  const queue = new Queue('refill-reminders', {
    connection,
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: 'exponential', delay: 30_000 },
      removeOnComplete: 100,
      removeOnFail: false,
    },
  });
  await queue.upsertJobScheduler('hourly-refill-tick', { every: 3_600_000 }, { name: 'tick' });
  if (orders) {
    await queue.upsertJobScheduler(
      'stale-payment-expiry',
      { every: 900_000 },
      { name: 'expire-stale-orders' },
    );
  }
  const worker = new Worker(
    'refill-reminders',
    async (job) => {
      if (job.name === 'expire-stale-orders' && orders) {
        return orders.expireStalePendingOrders(stalePaymentMinutes);
      }
      return refills.runDueReminders();
    },
    { connection },
  );
  worker.on('failed', (job, err) =>
    console.error(JSON.stringify({ queue: 'refill-reminders', jobId: job?.id, err: err.message })),
  );
  return {
    close: async () => {
      await worker.close();
      await queue.close();
      connection.disconnect();
    },
  };
}
