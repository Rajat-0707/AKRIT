import { cache, keys } from '../lib/redis.js';
import { config } from '../config.js';

// Locks an email for a while after too many wrong passwords, counted per
// email AND per IP address. Someone else typing your email wrongly from
// their own network cannot lock you out; an attacker hammering one account
// from one network is stopped after a few tries.
//
// Counts live in Redis (shared by every server instance). If Redis is down,
// an in-memory map is used instead so the protection never switches off.

const { maxFailures, windowSeconds } = config.loginLockout;
const memory = new Map();

function memoryCount(key) {
  const entry = memory.get(key);
  if (!entry) return 0;
  if (entry.expiresAt <= Date.now()) {
    memory.delete(key);
    return 0;
  }
  return entry.count;
}

function memoryIncrement(key) {
  if (memory.size > 10000) {
    for (const [k, v] of memory) if (v.expiresAt <= Date.now()) memory.delete(k);
  }
  memory.set(key, { count: memoryCount(key) + 1, expiresAt: Date.now() + windowSeconds * 1000 });
}

export async function isLocked(email, ip) {
  const key = keys.loginFailures(email, ip);
  const count = await cache.getNumber(key);
  return (count === null ? memoryCount(key) : count) >= maxFailures;
}

export async function recordFailure(email, ip) {
  const key = keys.loginFailures(email, ip);
  const count = await cache.incrWithTtl(key, windowSeconds);
  if (count === null) memoryIncrement(key);
}

export async function clearFailures(email, ip) {
  const key = keys.loginFailures(email, ip);
  memory.delete(key);
  await cache.del(key);
}

export const lockMinutes = Math.ceil(windowSeconds / 60);
