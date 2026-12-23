import mongoose from 'mongoose';
import { z } from 'zod';
import Message from '../models/Message.js';
import Notification from '../models/Notification.js';
import { cache, keys } from '../lib/redis.js';
import { AppError, conflict, tooManyRequests } from '../lib/errors.js';
import { emitToUser } from '../realtime/socket.js';
import { loadForParticipant } from './bookingService.js';
import { notify } from './notificationService.js';

// Chat lives inside a booking: only its client and artist can read or write.
// Closed bookings (rejected, cancelled, expired) keep their history read-only.
const OPEN_STATUSES = ['pending', 'accepted', 'completed'];
const MAX_MESSAGES_PER_10S = 20;

const toJson = (m) => ({
  id: m._id,
  booking_id: m.booking_id,
  sender_id: m.sender_id,
  body: m.body,
  read_at: m.read_at ?? null,
  created_at: m.createdAt,
});

async function chatContext(user, bookingId) {
  const { booking, role } = await loadForParticipant(user, bookingId);
  if (!role) throw new AppError(403, 'Only the client and the artist can use this chat');
  const otherId = String(role === 'client' ? booking.artist_id : booking.client_id);
  return { booking, otherId };
}

export async function send(user, bookingId, body) {
  // Flood guard per user (sockets bypass the HTTP rate limiter).
  const count = await cache.incrWithTtl(keys.chatThrottle(user.id), 10);
  if (count !== null && count > MAX_MESSAGES_PER_10S) throw tooManyRequests('You are sending messages too fast');

  const { booking, otherId } = await chatContext(user, bookingId);
  if (!OPEN_STATUSES.includes(booking.status)) throw conflict(`This booking is ${booking.status}; the chat is read-only`);

  const message = await Message.create({ booking_id: booking._id, sender_id: user.id, recipient_id: otherId, body });
  const json = toJson(message);
  emitToUser(user.id, 'chat:message', json); // the sender's other tabs
  emitToUser(otherId, 'chat:message', json);

  // One "new message" notification per chat until it is read, not one per message.
  const alreadyNotified = await Notification.exists({
    user_id: otherId,
    type: 'new_message',
    read_at: null,
    'data.booking_id': String(booking._id),
  });
  if (!alreadyNotified) {
    await notify(otherId, {
      type: 'new_message',
      title: 'New message',
      body: body.slice(0, 140),
      data: { booking_id: String(booking._id) },
    });
  }
  return json;
}

export async function list(user, bookingId, { before, limit }) {
  await chatContext(user, bookingId);
  const filter = { booking_id: bookingId, ...(before && { createdAt: { $lt: before } }) };
  // Newest page first from the database, returned oldest-first for display.
  const page = await Message.find(filter).sort({ createdAt: -1 }).limit(limit).lean();
  return { items: page.reverse().map(toJson), has_more: page.length === limit };
}

export async function markRead(user, bookingId) {
  const { otherId } = await chatContext(user, bookingId);
  const readAt = new Date();
  const { modifiedCount } = await Message.updateMany(
    { booking_id: bookingId, recipient_id: user.id, read_at: null },
    { $set: { read_at: readAt } }
  );
  if (modifiedCount) emitToUser(otherId, 'chat:read', { booking_id: bookingId, reader_id: user.id, read_at: readAt });
  return modifiedCount;
}

export async function unreadCounts(userId) {
  const rows = await Message.aggregate([
    { $match: { recipient_id: new mongoose.Types.ObjectId(userId), read_at: null } },
    { $group: { _id: '$booking_id', unread: { $sum: 1 } } },
  ]);
  return rows.map((r) => ({ booking_id: r._id, unread: r.unread }));
}

// ---------- socket events ----------

const sendSchema = z.object({
  booking_id: z.string().regex(/^[a-f\d]{24}$/i, 'booking_id is not valid'),
  body: z.string().trim().min(1, 'Message is empty').max(2000, 'Message is too long'),
});
const bookingOnly = z.object({ booking_id: z.string().regex(/^[a-f\d]{24}$/i, 'booking_id is not valid') });

function handler(schema, fn) {
  return async (payload, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    const parsed = schema.safeParse(payload ?? {});
    if (!parsed.success) return reply({ ok: false, error: parsed.error.issues[0].message });
    try {
      reply({ ok: true, ...(await fn(parsed.data)) });
    } catch (err) {
      reply({ ok: false, error: err instanceof AppError ? err.message : 'Something went wrong' });
      if (!(err instanceof AppError)) console.error('Socket handler failed:', err);
    }
  };
}

export function registerChatHandlers(socket) {
  const user = socket.data.user;
  socket.on('chat:send', handler(sendSchema, async ({ booking_id, body }) => ({ message: await send(user, booking_id, body) })));
  socket.on('chat:read', handler(bookingOnly, async ({ booking_id }) => ({ marked: await markRead(user, booking_id) })));
  socket.on(
    'chat:typing',
    handler(bookingOnly, async ({ booking_id }) => {
      const { otherId } = await chatContext(user, booking_id);
      emitToUser(otherId, 'chat:typing', { booking_id, user_id: user.id });
      return {};
    })
  );
}
