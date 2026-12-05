import { Queue, Worker } from 'bullmq';
import dbConnect from '../lib/mongodb.js';
import { CUSTOMER_LINK_JOB, CUSTOMER_LINK_PATTERN, CUSTOMER_LINK_QUEUE, linkRecentOrphanLeads } from '../lib/repairs/recentOrphanLeads.js';

export function setupCustomerLinkWorker(redis) {
  const queue = new Queue(CUSTOMER_LINK_QUEUE, { connection: redis });
  const worker = new Worker(CUSTOMER_LINK_QUEUE, async () => {
    await dbConnect();
    const result = await linkRecentOrphanLeads({ apply: true });
    delete result.samples;
    console.log('[customer-link] daily', JSON.stringify(result));
    return result;
  }, { connection: redis, concurrency: 1 });
  worker.on('failed', (job, err) => console.error(`[${CUSTOMER_LINK_QUEUE}] ${job?.id} failed:`, err?.message));
  queue.upsertJobScheduler(CUSTOMER_LINK_JOB, { pattern: CUSTOMER_LINK_PATTERN, tz: 'UTC' }, {
    name: CUSTOMER_LINK_JOB, data: {}, opts: { attempts: 1, removeOnComplete: 30, removeOnFail: 30 },
  }).catch((error) => console.error('[customer-link] could not register the daily job', error?.message));
  return { queue, worker };
}
