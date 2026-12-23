import Redis from 'ioredis';
import { config } from '../config.js';

// Redis is only a cache and a counter store. If it is down, every helper here
// returns "nothing cached" instead of throwing, and the API keeps working from
// MongoDB alone.

let redis = null;
let lastState = null;

function logState(state, err) {
  if (state === lastState || config.isTest) return;
  lastState = state;
  if (state === 'ready') console.log('Redis connected');
  else console.warn(`Redis unavailable (${err?.message || state}); serving without cache`);
}

export function connectRedis() {
  if (redis) return redis;
  redis = new Redis(config.redisUrl, {
    keyPrefix: config.redisKeyPrefix,
    // Fail fast instead of queueing commands while disconnected, so a request
    // never hangs waiting for Redis.
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 3000,
    retryStrategy: (times) => Math.min(times * 500, 5000),
  });
  redis.on('ready', () => logState('ready'));
  redis.on('error', (err) => logState('down', err));
  redis.on('end', () => logState('down'));
  return redis;
}

export function redisReady() {
  return redis?.status === 'ready';
}

export async function disconnectRedis() {
  if (!redis) return;
  try {
    await redis.quit();
  } catch {
    redis.disconnect();
  }
  redis = null;
}

export const cache = {
  async get(key) {
    if (!redisReady()) return null;
    try {
      const raw = await redis.get(key);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  },

  async set(key, value, ttlSeconds) {
    if (!redisReady()) return;
    try {
      await redis.set(key, JSON.stringify(value), 'EX', ttlSeconds);
    } catch {
      /* cache write is best effort */
    }
  },

  async del(...keys) {
    if (!redisReady() || keys.length === 0) return;
    try {
      await redis.del(...keys);
    } catch {
      /* best effort */
    }
  },

  // Counter with a time window; returns null when Redis is down.
  async incrWithTtl(key, ttlSeconds) {
    if (!redisReady()) return null;
    try {
      const [[, count]] = await redis.multi().incr(key).expire(key, ttlSeconds).exec();
      return count;
    } catch {
      return null;
    }
  },

  async getNumber(key) {
    if (!redisReady()) return null;
    try {
      const raw = await redis.get(key);
      return raw === null ? 0 : Number(raw);
    } catch {
      return null;
    }
  },

  async incr(key) {
    if (!redisReady()) return null;
    try {
      return await redis.incr(key);
    } catch {
      return null;
    }
  },
};

// Every cache key in one place, so a reader can see what is cached and for how long.
export const keys = {
  artistMe: (userId) => `artist:me:${userId}`,
  artistPublic: (userId) => `artist:public:${userId}`,
  // Search results are namespaced by a version number. Changing an artist bumps
  // the version, which makes every old search entry unreachable at once,
  // instead of scanning Redis with KEYS (which blocks the whole server).
  searchVersion: 'artists:search:version',
  search: (version, params) => `artists:search:v${version}:${JSON.stringify(params)}`,
  clientBookings: (userId) => `bookings:client:${userId}`,
  artistBookings: (userId) => `bookings:artist:${userId}`,
  loginFailures: (email, ip) => `login:fail:${email}:${ip}`,
  authState: (userId) => `auth:${userId}`,
  analytics: (artistId, months) => `analytics:${artistId}:${months}`,
  chatThrottle: (userId) => `chat:rate:${userId}`,
};

export const TTL = {
  artist: 60 * 60,
  search: 10 * 60,
  bookings: 5 * 60,
  authState: 5 * 60,
  analytics: 10 * 60,
};

// Separate connections for libraries that need their own (BullMQ, Socket.io adapter).
// No key prefix here: those libraries take a prefix option of their own.
export function newRedisConnection(options = {}) {
  return new Redis(config.redisUrl, { connectTimeout: 3000, ...options });
}
