import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import path from 'node:path';
import { config } from './config.js';
import { dbReady } from './lib/db.js';
import { redisReady } from './lib/redis.js';
import { UPLOADS_DIR } from './lib/images.js';
import { apiLimiter } from './middleware/rateLimit.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import authRoutes from './routes/auth.js';
import artistsRoutes from './routes/artists.js';
import artistRoutes from './routes/artist.js';
import bookingsRoutes from './routes/bookings.js';
import notificationsRoutes from './routes/notifications.js';
import adminRoutes from './routes/admin.js';
import paymentsRoutes from './routes/payments.js';
import { jobsMode } from './jobs/queue.js';

const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp']);

// Builds the Express app without starting it, so tests can use it directly.
export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);

  // Security headers. Images are loaded by the frontend from another origin,
  // so they must be allowed cross-origin.
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));

  // Only the origins listed in CORS_ORIGINS may call the API from a browser.
  app.use(
    cors({
      origin(origin, cb) {
        cb(null, !origin || config.corsOrigins.includes(origin));
      },
      methods: ['GET', 'POST', 'PATCH', 'DELETE'],
      allowedHeaders: ['Content-Type', 'Authorization'],
      maxAge: 600,
    })
  );

  // Before the JSON parser: the webhook signature is checked over the raw body.
  app.use('/api', paymentsRoutes);

  app.use(express.json({ limit: '100kb' }));
  app.use(express.urlencoded({ extended: false, limit: '100kb' }));
  if (!config.isTest) app.use(morgan(config.isProd ? 'combined' : 'dev'));

  // Uploaded photos. Only image files are served, never with a guessed type and
  // with a CSP that blocks scripts, so an uploaded file can never run as a page.
  app.use(
    '/uploads',
    (req, res, next) => (IMAGE_EXT.has(path.extname(req.path).toLowerCase()) ? next() : notFoundHandler(req, res)),
    express.static(UPLOADS_DIR, {
      maxAge: '7d',
      index: false,
      dotfiles: 'deny',
      setHeaders(res) {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
      },
    })
  );

  app.get('/api/health', (_req, res) => {
    const db = dbReady();
    res.status(db ? 200 : 503).json({
      success: db,
      status: db ? 'ok' : 'degraded',
      db,
      redis: redisReady(),
      jobs: jobsMode(),
      payments: config.payments.mode,
    });
  });

  app.use('/api', apiLimiter);
  app.use('/api', authRoutes);
  app.use('/api', artistsRoutes);
  app.use('/api', artistRoutes);
  app.use('/api', bookingsRoutes);
  app.use('/api', notificationsRoutes);
  app.use('/api', adminRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
