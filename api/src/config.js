import 'dotenv/config';

// All settings are read and checked once, here. The server refuses to start
// with a missing or weak secret instead of silently falling back to a default.

const env = process.env.NODE_ENV || 'development';
const isProd = env === 'production';

function fail(message) {
  throw new Error(`Config error: ${message}`);
}

const jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret) fail('JWT_SECRET is not set');
if (jwtSecret.length < 32) fail('JWT_SECRET must be at least 32 characters');

const mongoUri = process.env.MONGO_URI;
if (!mongoUri) fail('MONGO_URI is not set');

const port = Number(process.env.PORT) || 4000;

function intFromEnv(name, fallback) {
  const n = Number(process.env[name]);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

// "1" = trust one proxy hop (Render, Railway, Nginx). Needed so req.ip is the
// real visitor and rate limits are not shared by everyone behind the proxy.
function trustProxyFromEnv() {
  const raw = process.env.TRUST_PROXY;
  if (raw === undefined || raw === '') return isProd ? 1 : false;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  const n = Number(raw);
  return Number.isInteger(n) ? n : raw;
}

const defaultOrigins = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
];

export const config = {
  env,
  isProd,
  isTest: env === 'test',
  port,
  mongoUri,
  jwtSecret,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  redisUrl: process.env.REDIS_URL || 'redis://127.0.0.1:6379',
  redisKeyPrefix: process.env.REDIS_KEY_PREFIX ?? 'akrit:',
  corsOrigins: (process.env.CORS_ORIGINS ? process.env.CORS_ORIGINS.split(',') : defaultOrigins)
    .map((s) => s.trim().replace(/\/$/, ''))
    .filter(Boolean),
  // Base URL used to build links to uploaded images. Set it to the API's public
  // address when deployed, e.g. https://api.akrit.in
  publicUrl: (process.env.PUBLIC_URL || `http://localhost:${port}`).replace(/\/$/, ''),
  trustProxy: trustProxyFromEnv(),
  rateLimits: {
    apiPer15Min: intFromEnv('RATE_LIMIT_API', 300),
    loginPer15Min: intFromEnv('RATE_LIMIT_LOGIN', 20),
    registerPerHour: intFromEnv('RATE_LIMIT_REGISTER', 10),
  },
  loginLockout: {
    maxFailures: intFromEnv('LOGIN_MAX_FAILURES', 5),
    windowSeconds: intFromEnv('LOGIN_LOCK_SECONDS', 15 * 60),
  },

  // Email. Without SMTP settings, mails are kept in memory and printed in development.
  mail: {
    host: process.env.SMTP_HOST || '',
    port: Number(process.env.SMTP_PORT) || 587,
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
    from: process.env.MAIL_FROM || 'AKRIT <no-reply@akrit.local>',
  },
  frontendUrl: (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/$/, ''),

  // Background jobs (BullMQ on Redis). RUN_WORKER=false when the worker runs as
  // its own process (npm run worker).
  jobs: {
    runWorker: process.env.RUN_WORKER !== 'false',
    prefix: process.env.BULL_PREFIX || `${process.env.REDIS_KEY_PREFIX ?? 'akrit:'}bull`,
    maintenanceEveryMs: intFromEnv('MAINTENANCE_EVERY_MS', 60 * 60 * 1000),
    // Pending requests nobody answered are closed after this many days.
    expirePendingAfterDays: intFromEnv('EXPIRE_PENDING_AFTER_DAYS', 14),
  },

  // Razorpay. Without keys (and outside production) a built-in demo gateway is
  // used, so the whole deposit flow can be tried without real money.
  payments: {
    keyId: process.env.RAZORPAY_KEY_ID || '',
    keySecret: process.env.RAZORPAY_KEY_SECRET || '',
    webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET || '',
    // Client cancels this many days or more before the event: full deposit back.
    // Later than that: the deposit is kept by the artist.
    fullRefundDaysBefore: intFromEnv('FULL_REFUND_DAYS_BEFORE', 7),
  },
};

config.payments.mode = config.payments.keyId && config.payments.keySecret ? 'razorpay' : isProd ? 'off' : 'demo';
if (config.payments.mode === 'demo') {
  config.payments.keyId = 'rzp_demo_key';
  config.payments.keySecret = process.env.DEMO_PAYMENT_SECRET || 'demo_key_secret';
  config.payments.webhookSecret = config.payments.webhookSecret || 'demo_webhook_secret';
}
