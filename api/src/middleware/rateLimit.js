import { rateLimit } from 'express-rate-limit';
import { config } from '../config.js';

// Per-IP limits (in memory, so per server instance). Wrong-password lockouts
// per account are handled in services/loginGuard.js.

const limiter = (windowMs, limit, message) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { success: false, error: message },
  });

export const apiLimiter = limiter(15 * 60 * 1000, config.rateLimits.apiPer15Min, 'Too many requests, please slow down.');

export const loginLimiter = limiter(
  15 * 60 * 1000,
  config.rateLimits.loginPer15Min,
  'Too many login attempts from this network. Try again in 15 minutes.'
);

export const registerLimiter = limiter(
  60 * 60 * 1000,
  config.rateLimits.registerPerHour,
  'Too many sign-ups from this network. Try again later.'
);
