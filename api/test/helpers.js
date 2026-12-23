// Shared test setup: points the app at a throwaway database and Redis prefix,
// then loads it. Import this before anything from src/.
//
// Needs a local MongoDB. Uses MONGO_URI_TEST (default mongodb://127.0.0.1:27017/akrit_test),
// which is WIPED before and after each test file.
// Run with TEST_REDIS_URL=redis://127.0.0.1:1 to test with Redis down.
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';

const TEST_DB = process.env.MONGO_URI_TEST || 'mongodb://127.0.0.1:27017/akrit_test';
if (!/test/i.test(new URL(TEST_DB.replace(/^mongodb(\+srv)?:/, 'http:')).pathname)) {
  throw new Error(`Refusing to run: MONGO_URI_TEST must point at a database with "test" in its name (got ${TEST_DB})`);
}
process.env.NODE_ENV = 'test';
process.env.MONGO_URI = TEST_DB;
process.env.JWT_SECRET = 'test-secret-only-for-the-test-suite-0123456789';
process.env.REDIS_URL = process.env.TEST_REDIS_URL || process.env.REDIS_URL || 'redis://127.0.0.1:6379';
process.env.REDIS_KEY_PREFIX = 'akrit-test:';
process.env.BULL_PREFIX = 'akrit-test:bull';
process.env.TRUST_PROXY = '1'; // lets each test pick its "IP" with X-Forwarded-For
process.env.PUBLIC_URL = 'http://api.test.local';
process.env.RATE_LIMIT_REGISTER = '1000';
process.env.RATE_LIMIT_LOGIN = '1000';
process.env.RATE_LIMIT_API = '100000';
// Tests decide when maintenance runs; keep the automatic schedule out of the way.
process.env.MAINTENANCE_EVERY_MS = String(24 * 3600 * 1000);
// Payments: always the demo gateway in tests, never real Razorpay keys from .env.
delete process.env.RAZORPAY_KEY_ID;
delete process.env.RAZORPAY_KEY_SECRET;
delete process.env.RAZORPAY_WEBHOOK_SECRET;
// Mail: never real SMTP from .env.
delete process.env.SMTP_HOST;

const here = path.dirname(fileURLToPath(import.meta.url));
export const IMAGES_DIR = path.join(here, '..', 'uploads', 'images');

const { createApp } = await import('../src/app.js');
const { connectDB, disconnectDB } = await import('../src/lib/db.js');
const { connectRedis, disconnectRedis, redisReady } = await import('../src/lib/redis.js');
const { default: mongoose } = await import('mongoose');
const models = {
  User: (await import('../src/models/User.js')).default,
  ArtistProfile: (await import('../src/models/ArtistProfile.js')).default,
  BookingRequest: (await import('../src/models/BookingRequest.js')).default,
  ArtistBlock: (await import('../src/models/ArtistBlock.js')).default,
  Review: (await import('../src/models/Review.js')).default,
  Message: (await import('../src/models/Message.js')).default,
  Notification: (await import('../src/models/Notification.js')).default,
  Payment: (await import('../src/models/Payment.js')).default,
  WebhookEvent: (await import('../src/models/WebhookEvent.js')).default,
  AuditLog: (await import('../src/models/AuditLog.js')).default,
};
export { models, mongoose, redisReady };

export const app = createApp();
export const api = () => request(app);
export const auth = (token) => ({ Authorization: `Bearer ${token}` });

const createdImages = new Set();
export const trackImage = (url) => url && createdImages.add(path.basename(url));
export const imageFiles = () => (fs.existsSync(IMAGES_DIR) ? fs.readdirSync(IMAGES_DIR) : []);

// Smallest buffers that pass the file-type check (only the first bytes matter).
export const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.alloc(32)]);
export const HTML = Buffer.from('<html><script>alert(document.cookie)</script></html>');

export const daysFromNow = (n) => {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

export async function register(body, ip = '10.0.0.1') {
  return api().post('/api/register').set('X-Forwarded-For', ip).send(body);
}
export async function login(email, password, ip = '10.0.0.1') {
  return api().post('/api/login').set('X-Forwarded-For', ip).send({ email, password });
}
export async function tokenFor(email, password = 'password123') {
  const res = await login(email, password);
  if (res.status !== 200) throw new Error(`login ${email} failed: ${res.status} ${res.text}`);
  return res.body.token;
}

// Polls until check() returns a truthy value (for work done by background jobs).
export async function waitFor(check, { timeout = 8000, interval = 50, what = 'condition' } = {}) {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, interval));
  }
}

export async function setUp() {
  connectRedis();
  await connectDB();
  await mongoose.connection.dropDatabase();
  await Promise.all(Object.values(models).map((m) => m.init())); // build indexes
  for (let i = 0; i < 20 && !redisReady() && !process.env.TEST_REDIS_URL; i++) await new Promise((r) => setTimeout(r, 100));
  console.log(`# Redis ${redisReady() ? 'connected' : 'NOT connected (testing the no-Redis fallback)'}`);
}

export async function tearDown() {
  await mongoose.connection.dropDatabase();
  if (redisReady()) {
    const { default: Redis } = await import('ioredis');
    const raw = new Redis(process.env.REDIS_URL);
    const stale = await raw.keys('akrit-test:*'); // fine for a test-only prefix
    if (stale.length) await raw.del(...stale);
    await raw.quit();
  }
  for (const name of createdImages) fs.rmSync(path.join(IMAGES_DIR, name), { force: true });
  await disconnectRedis();
  await disconnectDB();
}
