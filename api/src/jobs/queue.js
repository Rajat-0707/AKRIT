import { Queue, Worker } from 'bullmq';
import { config } from '../config.js';
import { newRedisConnection, redisReady } from '../lib/redis.js';
import { processJob } from './processors.js';

// Background work runs on a BullMQ queue in Redis:
//   email        send one email (retried with backoff if SMTP fails)
//   refund       refund a deposit through Razorpay (retried until it succeeds)
//   maintenance  hourly: expire unanswered requests, send next-day reminders
//
// Without Redis the same functions run inside the API process instead
// (emails and refunds straight away, maintenance on a timer), so no feature
// depends on Redis being up.

const QUEUE_NAME = 'akrit-jobs';
const DEFAULT_JOB_OPTIONS = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 5000 },
  removeOnComplete: 1000,
  removeOnFail: 5000,
};

let queue = null;
let worker = null;
let fallbackTimer = null;
// BullMQ does not close connections it was given, so they are closed here on shutdown.
const connections = [];

function connection(options) {
  const conn = newRedisConnection(options);
  conn.on('error', () => {});
  connections.push(conn);
  return conn;
}

export function startJobs() {
  if (redisReady()) {
    queue = new Queue(QUEUE_NAME, {
      // Fail fast when Redis drops, so enqueue() can fall back instead of hanging.
      connection: connection({ maxRetriesPerRequest: null, enableOfflineQueue: false }),
      prefix: config.jobs.prefix,
      defaultJobOptions: DEFAULT_JOB_OPTIONS,
    });
    queue.on('error', () => {});
    queue
      .upsertJobScheduler('maintenance', { every: config.jobs.maintenanceEveryMs }, { name: 'maintenance', data: {} })
      .catch((err) => console.error('Could not schedule maintenance job:', err.message));
    if (config.jobs.runWorker) startWorker();
    return 'redis';
  }
  // No Redis: hourly maintenance on a timer in this process.
  fallbackTimer = setInterval(() => runInline('maintenance', {}), config.jobs.maintenanceEveryMs);
  fallbackTimer.unref();
  return 'in-process';
}

export function startWorker() {
  worker = new Worker(QUEUE_NAME, processJob, {
    connection: connection({ maxRetriesPerRequest: null }),
    prefix: config.jobs.prefix,
    concurrency: 5,
  });
  worker.on('failed', (job, err) => {
    if (!config.isTest) console.error(`Job ${job?.name} failed (try ${job?.attemptsMade}):`, err.message);
  });
  worker.on('error', () => {});
  return worker;
}

function runInline(name, data) {
  processJob({ name, data, attemptsMade: 0 }).catch((err) => console.error(`Job ${name} failed:`, err.message));
}

// Adds a job, or runs it right away in this process if Redis is not available.
export async function enqueue(name, data = {}, opts = {}) {
  if (queue && redisReady()) {
    try {
      await queue.add(name, data, opts);
      return 'queued';
    } catch (err) {
      console.error(`Could not queue ${name}, running it now:`, err.message);
    }
  }
  runInline(name, data);
  return 'inline';
}

export async function stopJobs() {
  clearInterval(fallbackTimer);
  fallbackTimer = null;
  await Promise.allSettled([worker?.close(), queue?.close()]);
  await Promise.allSettled(connections.splice(0).map((c) => c.quit().catch(() => c.disconnect())));
  worker = null;
  queue = null;
}

export const jobsMode = () => (queue ? 'redis' : fallbackTimer ? 'in-process' : 'off');
