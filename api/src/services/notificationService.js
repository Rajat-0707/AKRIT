import Notification from '../models/Notification.js';
import User from '../models/User.js';
import { config } from '../config.js';
import { emitToUser } from '../realtime/socket.js';
import { enqueue } from '../jobs/queue.js';
import { notFound } from '../lib/errors.js';

const toJson = (n) => ({
  id: n._id,
  type: n.type,
  title: n.title,
  body: n.body ?? null,
  data: n.data ?? {},
  read: Boolean(n.read_at),
  created_at: n.createdAt,
});

// Saves a notification, pushes it to the user's open tabs at once, and (when
// email: true) queues an email. A failure here is logged, never thrown: the
// action that caused it (a booking, a payment) has already succeeded.
export async function notify(userId, { type, title, body, data = {}, email = false, link }) {
  try {
    const n = await Notification.create({ user_id: userId, type, title, body, data });
    emitToUser(String(userId), 'notification', toJson(n));
    if (email) {
      const user = await User.findById(userId).select('email status').lean();
      if (user?.email && user.status !== 'banned') {
        const url = `${config.frontendUrl}${link || ''}`;
        await enqueue('email', { to: user.email, subject: title, text: `${body || title}\n\n${url}` });
      }
    }
    return n;
  } catch (err) {
    console.error('Notification failed:', err.message);
    return null;
  }
}

export async function list(userId, { page, limit, unread }) {
  const filter = { user_id: userId, ...(unread === 'true' && { read_at: null }) };
  const [items, total, unreadCount] = await Promise.all([
    Notification.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    Notification.countDocuments(filter),
    Notification.countDocuments({ user_id: userId, read_at: null }),
  ]);
  return { items: items.map(toJson), total, unread: unreadCount, page, limit };
}

export async function markRead(userId, id) {
  const n = await Notification.findOneAndUpdate({ _id: id, user_id: userId }, { $set: { read_at: new Date() } }, { new: true }).lean();
  if (!n) throw notFound('Notification not found');
  return toJson(n);
}

export async function markAllRead(userId) {
  const { modifiedCount } = await Notification.updateMany({ user_id: userId, read_at: null }, { $set: { read_at: new Date() } });
  return modifiedCount;
}
