// Runs the background job worker as its own process (npm run worker), for when
// the API runs with RUN_WORKER=false. Same jobs, same code.
import { connectDB, disconnectDB } from './lib/db.js';
import { connectRedis, disconnectRedis, redisReady } from './lib/redis.js';
import { startWorker } from './jobs/queue.js';

connectRedis();
await connectDB();
for (let i = 0; i < 30 && !redisReady(); i++) await new Promise((r) => setTimeout(r, 100));
if (!redisReady()) {
  console.error('The worker needs Redis (REDIS_URL).');
  process.exit(1);
}

const worker = startWorker();
console.log('Job worker running');

const shutdown = async () => {
  await worker.close();
  await Promise.allSettled([disconnectDB(), disconnectRedis()]);
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
