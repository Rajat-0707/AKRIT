import http from 'node:http';
import { config } from './config.js';
import { createApp } from './app.js';
import { connectDB, disconnectDB } from './lib/db.js';
import { connectRedis, disconnectRedis, redisReady } from './lib/redis.js';
import { initSocket, closeSocket } from './realtime/socket.js';
import { registerChatHandlers } from './services/chatService.js';
import { startJobs, stopJobs } from './jobs/queue.js';

async function start() {
  connectRedis();
  await connectDB();
  // Give Redis a moment: with it, jobs go to BullMQ and sockets use the Redis
  // adapter. Without it, both fall back to running inside this one process.
  for (let i = 0; i < 30 && !redisReady(); i++) await new Promise((r) => setTimeout(r, 100));

  const server = http.createServer(createApp());
  await initSocket(server, registerChatHandlers);
  const jobs = startJobs();

  server.listen(config.port, () => {
    console.log(`API listening on http://localhost:${config.port} (${config.env})`);
    console.log(`Redis: ${redisReady() ? 'on' : 'off'} | jobs: ${jobs} | payments: ${config.payments.mode}`);
  });

  // Stop taking new requests, let running ones finish, then close connections.
  let stopping = false;
  const shutdown = (signal) => {
    if (stopping) return;
    stopping = true;
    console.log(`${signal} received, shutting down`);
    const force = setTimeout(() => process.exit(1), 10000);
    force.unref();
    server.close(async () => {
      await stopJobs();
      await Promise.allSettled([disconnectDB(), disconnectRedis()]);
      process.exit(0);
    });
    closeSocket(); // also ends open socket connections so server.close can finish
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

start().catch((err) => {
  console.error('Failed to start server:', err.message);
  process.exit(1);
});
