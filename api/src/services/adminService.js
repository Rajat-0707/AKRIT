import User from '../models/User.js';
import ArtistProfile from '../models/ArtistProfile.js';
import BookingRequest from '../models/BookingRequest.js';
import Payment from '../models/Payment.js';
import Review from '../models/Review.js';
import AuditLog from '../models/AuditLog.js';
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import { forgetAuthState } from '../middleware/auth.js';
import { invalidateArtist } from './artistService.js';
import { notify } from './notificationService.js';
import { setHidden } from './reviewService.js';

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Every admin change is written to the audit log: who, what, on whom, from where.
async function audit(actor, action, targetType, targetId, details, ip) {
  await AuditLog.create({ actor_id: actor.id, action, target_type: targetType, target_id: targetId, details, ip });
}

export async function listUsers({ role, status, q, page, limit }) {
  const filter = {};
  if (role) filter.role = role;
  if (status) filter.status = status === 'active' ? { $ne: 'banned' } : 'banned';
  if (q) filter.$or = [{ name: { $regex: escapeRegex(q), $options: 'i' } }, { email: { $regex: escapeRegex(q), $options: 'i' } }];

  const [users, total] = await Promise.all([
    User.find(filter).sort({ _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    User.countDocuments(filter),
  ]);
  const profiles = await ArtistProfile.find({ user_id: { $in: users.filter((u) => u.role === 'artist').map((u) => u._id) } })
    .select('user_id verified')
    .lean();
  const verified = new Set(profiles.filter((p) => p.verified).map((p) => String(p.user_id)));

  return {
    items: users.map((u) => ({
      id: u._id,
      role: u.role,
      name: u.name ?? null,
      email: u.email,
      status: u.status ?? 'active',
      banned_reason: u.banned_reason ?? null,
      ...(u.role === 'artist' && { verified: verified.has(String(u._id)) }),
      created_at: u.createdAt,
      last_login_at: u.last_login_at ?? null,
    })),
    total,
    page,
    limit,
  };
}

export async function setUserStatus(actor, userId, { status, reason }, ip) {
  if (userId === actor.id) throw badRequest('You cannot change your own status');
  const target = await User.findById(userId).select('role status').lean();
  if (!target) throw notFound('User not found');
  if (target.role === 'admin') throw forbidden('Admin accounts cannot be banned here');

  const update =
    status === 'banned'
      ? // Raising token_version logs the user out of every device at once.
        { $set: { status: 'banned', banned_reason: reason }, $inc: { token_version: 1 } }
      : { $set: { status: 'active' }, $unset: { banned_reason: '' } };
  await User.updateOne({ _id: userId }, update);
  await forgetAuthState(userId);
  if (target.role === 'artist') await invalidateArtist(userId); // hide from / show in search at once

  await audit(actor, status === 'banned' ? 'user.ban' : 'user.unban', 'user', userId, { reason, previous: target.status ?? 'active' }, ip);
  return { id: userId, status };
}

export async function verifyArtist(actor, artistId, verified, ip) {
  if (!(await User.exists({ _id: artistId, role: 'artist' }))) throw notFound('Artist not found');
  await ArtistProfile.updateOne(
    { user_id: artistId },
    { $set: { verified, ...(verified && { verified_at: new Date() }) }, $setOnInsert: { user_id: artistId } },
    { upsert: true }
  );
  await invalidateArtist(artistId);
  if (verified) {
    await notify(artistId, {
      type: 'artist_verified',
      title: 'Your profile is verified',
      body: 'Clients now see a verified badge on your profile.',
      email: true,
      link: '/artist-dashboard',
    });
  }
  await audit(actor, verified ? 'artist.verify' : 'artist.unverify', 'user', artistId, {}, ip);
  return { id: artistId, verified };
}

export async function setReviewHidden(actor, reviewId, hidden, ip) {
  const review = await setHidden(reviewId, hidden);
  await audit(actor, hidden ? 'review.hide' : 'review.show', 'review', reviewId, { artist_id: review.artist_id }, ip);
  return { id: reviewId, hidden };
}

export async function listBookings({ status, page, limit }) {
  const filter = status ? { status } : {};
  const [items, total] = await Promise.all([
    BookingRequest.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .populate('client_id', 'name email')
      .populate('artist_id', 'name email')
      .lean(),
    BookingRequest.countDocuments(filter),
  ]);
  return { items, total, page, limit };
}

export async function stats() {
  const since = new Date(Date.now() - 30 * 24 * 3600 * 1000);
  const [usersByRole, banned, newUsers, bookingsByStatus, [paid], [refunded], [reviews], verifiedArtists] = await Promise.all([
    User.aggregate([{ $group: { _id: '$role', n: { $sum: 1 } } }]),
    User.countDocuments({ status: 'banned' }),
    User.countDocuments({ createdAt: { $gte: since } }),
    BookingRequest.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
    Payment.aggregate([{ $match: { status: { $in: ['paid', 'refund_pending', 'refunded'] } } }, { $group: { _id: null, total: { $sum: '$amount' }, n: { $sum: 1 } } }]),
    Payment.aggregate([{ $match: { status: 'refunded' } }, { $group: { _id: null, total: { $sum: '$refund_amount' }, n: { $sum: 1 } } }]),
    Review.aggregate([{ $match: { hidden: false } }, { $group: { _id: null, avg: { $avg: '$rating' }, n: { $sum: 1 } } }]),
    ArtistProfile.countDocuments({ verified: true }),
  ]);
  return {
    users: { by_role: Object.fromEntries(usersByRole.map((r) => [r._id, r.n])), banned, new_last_30_days: newUsers },
    artists: { verified: verifiedArtists },
    bookings: { by_status: Object.fromEntries(bookingsByStatus.map((s) => [s._id, s.n])) },
    payments: {
      deposits_collected: (paid?.total ?? 0) / 100,
      deposits_count: paid?.n ?? 0,
      refunded: (refunded?.total ?? 0) / 100,
      refunds_count: refunded?.n ?? 0,
    },
    reviews: { count: reviews?.n ?? 0, average: reviews ? Math.round(reviews.avg * 10) / 10 : null },
  };
}

export async function auditLog({ page, limit, target_id }) {
  const filter = target_id ? { target_id } : {};
  const [items, total] = await Promise.all([
    AuditLog.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).populate('actor_id', 'name email').lean(),
    AuditLog.countDocuments(filter),
  ]);
  return { items, total, page, limit };
}
