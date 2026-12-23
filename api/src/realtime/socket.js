import { Server } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { config } from '../config.js';
import { newRedisConnection, redisReady } from '../lib/redis.js';
import { verifyToken } from '../middleware/auth.js';

// Real-time channel. The browser connects with its JWT:
//   io(API_URL, { auth: { token } })
// Every user joins a private room "user:<id>"; the server pushes to that room:
//   notification     a new notification (same object as GET /api/notifications)
//   chat:message     a new chat message in one of the user's bookings
//   chat:read        the other person read the chat
//   chat:typing      the other person is typing
// Client -> server events: chat:send, chat:read, chat:typing (see chatHandlers).
//
// With Redis, the Redis adapter relays events between API instances, so a user
// connected to server A gets events produced on server B.

let io = null;
let adapterClients = [];

export async function initSocket(httpServer, registerHandlers) {
  io = new Server(httpServer, {
    cors: { origin: config.corsOrigins },
    serveClient: false,
  });

  if (redisReady()) {
    const pub = newRedisConnection();
    const sub = pub.duplicate();
    pub.on('error', () => {});
    sub.on('error', () => {});
    adapterClients = [pub, sub];
    io.adapter(createAdapter(pub, sub, { key: `${config.redisKeyPrefix}socket.io` }));
  }

  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (!token) throw new Error('Missing token');
      socket.data.user = await verifyToken(token);
      next();
    } catch (err) {
      next(new Error(err.message || 'Unauthorized'));
    }
  });

  io.on('connection', (socket) => {
    socket.join(`user:${socket.data.user.id}`);
    registerHandlers?.(socket);
  });

  return io;
}

export function emitToUser(userId, event, payload) {
  io?.to(`user:${userId}`).emit(event, payload);
}

export async function closeSocket() {
  if (io) await new Promise((resolve) => io.close(() => resolve()));
  io = null;
  for (const client of adapterClients) client.disconnect();
  adapterClients = [];
}
