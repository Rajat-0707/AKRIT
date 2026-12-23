import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { isObjectId } from '../lib/db.js';
import { cache, keys, TTL } from '../lib/redis.js';
import { asyncHandler, unauthorized, forbidden } from '../lib/errors.js';
import User from '../models/User.js';

// The token carries the user id, role and token version ("tv"). Name and email
// are read from the database when needed, so they are never stale.
export function signToken(user) {
  return jwt.sign({ sub: String(user._id), role: user.role, tv: user.token_version ?? 0 }, config.jwtSecret, {
    algorithm: 'HS256',
    expiresIn: config.jwtExpiresIn,
  });
}

// The user's current role, ban status and token version. Cached for a few
// minutes, and cleared the moment an admin bans someone or the user logs out
// everywhere, so a stolen or old token stops working right away.
export async function loadAuthState(userId) {
  const key = keys.authState(userId);
  const cached = await cache.get(key);
  if (cached) return cached;
  const user = await User.findById(userId).select('role status token_version').lean();
  if (!user) return null;
  const state = { role: user.role, status: user.status || 'active', tv: user.token_version || 0 };
  await cache.set(key, state, TTL.authState);
  return state;
}

export async function forgetAuthState(userId) {
  await cache.del(keys.authState(String(userId)));
}

// Used by HTTP requests and by Socket.io connections alike.
export async function verifyToken(token) {
  let decoded;
  try {
    decoded = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
  } catch {
    throw unauthorized('Invalid or expired token');
  }
  if (!isObjectId(decoded.sub)) throw unauthorized('Invalid or expired token');

  const state = await loadAuthState(decoded.sub);
  if (!state) throw unauthorized('Account no longer exists');
  if (state.status === 'banned') throw forbidden('This account has been suspended');
  if ((decoded.tv ?? 0) !== state.tv) throw unauthorized('Session ended, please log in again');
  return { id: decoded.sub, role: state.role };
}

export const authRequired = asyncHandler(async (req, _res, next) => {
  const match = (req.headers.authorization || '').match(/^Bearer\s+(\S+)$/i);
  if (!match) throw unauthorized('Missing token');
  req.user = await verifyToken(match[1]);
  next();
});

// requireRole('artist'): use after authRequired.
export const requireRole = (...roles) => (req, _res, next) => {
  if (!req.user || !roles.includes(req.user.role)) {
    return next(forbidden(`Only ${roles.join(' or ')} accounts can do this`));
  }
  next();
};
