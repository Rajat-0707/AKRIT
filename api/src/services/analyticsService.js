import mongoose from 'mongoose';
import BookingRequest from '../models/BookingRequest.js';
import Payment from '../models/Payment.js';
import Review from '../models/Review.js';
import ArtistProfile from '../models/ArtistProfile.js';
import { cache, keys, TTL } from '../lib/redis.js';
import { startOfUtcDay } from '../lib/dates.js';

const ACCEPTED = ['accepted', 'completed'];

function monthKeys(from, months) {
  return Array.from({ length: months }, (_, i) => {
    const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + i, 1));
    return d.toISOString().slice(0, 7);
  });
}

// Dashboard numbers for one artist over the last N months, computed in MongoDB
// with one $facet aggregation (one pass over the artist's bookings), cached for
// 10 minutes.
export async function forArtist(artistId, months) {
  const key = keys.analytics(artistId, months);
  const cached = await cache.get(key);
  if (cached) return cached;

  const now = new Date();
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (months - 1), 1));
  const artist = new mongoose.Types.ObjectId(artistId);
  const isAccepted = { $in: ['$status', ACCEPTED] };

  const [[facets], [deposits], stars, profile, upcoming] = await Promise.all([
    BookingRequest.aggregate([
      { $match: { artist_id: artist, createdAt: { $gte: from } } },
      {
        $facet: {
          byMonth: [
            {
              $group: {
                _id: { $dateToString: { format: '%Y-%m', date: '$createdAt' } },
                requests: { $sum: 1 },
                accepted: { $sum: { $cond: [isAccepted, 1, 0] } },
                completed: { $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] } },
                earnings: { $sum: { $cond: [{ $eq: ['$status', 'completed'] }, { $ifNull: ['$budget', 0] }, 0] } },
              },
            },
          ],
          byStatus: [{ $group: { _id: '$status', n: { $sum: 1 } } }],
          byEventType: [{ $group: { _id: '$event_type', n: { $sum: 1 } } }, { $sort: { n: -1 } }],
          // Acceptance rate counts only the artist's own answers, not requests
          // closed automatically because the day was already taken.
          answered: [
            { $match: { responded_at: { $exists: true }, auto_declined: { $ne: true } } },
            {
              $group: {
                _id: null,
                answered: { $sum: 1 },
                accepted: { $sum: { $cond: [isAccepted, 1, 0] } },
                avgResponseMs: { $avg: { $subtract: ['$responded_at', '$createdAt'] } },
              },
            },
          ],
        },
      },
    ]),
    // Every deposit paid in the period, and how much of it was later refunded.
    Payment.aggregate([
      { $match: { artist_id: artist, paid_at: { $gte: from }, status: { $in: ['paid', 'refund_pending', 'refunded'] } } },
      {
        $group: {
          _id: null,
          total: { $sum: '$amount' },
          refunded: { $sum: { $cond: [{ $eq: ['$status', 'refunded'] }, '$refund_amount', 0] } },
          count: { $sum: 1 },
        },
      },
    ]),
    Review.aggregate([{ $match: { artist_id: artist, hidden: false } }, { $group: { _id: '$rating', n: { $sum: 1 } } }]),
    ArtistProfile.findOne({ user_id: artistId }).select('rating_avg reviews_count').lean(),
    BookingRequest.countDocuments({ artist_id: artistId, status: 'accepted', event_date: { $gte: startOfUtcDay(now) } }),
  ]);

  const monthMap = new Map(facets.byMonth.map((m) => [m._id, m]));
  const byStatus = Object.fromEntries(facets.byStatus.map((s) => [s._id, s.n]));
  const answered = facets.answered[0];
  const breakdown = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
  for (const s of stars) breakdown[s._id] = s.n;

  const result = {
    period: { months, from: from.toISOString().slice(0, 10) },
    totals: {
      requests: Object.values(byStatus).reduce((a, b) => a + b, 0),
      by_status: byStatus,
      upcoming_confirmed: upcoming,
      acceptance_rate: answered?.answered ? Math.round((answered.accepted / answered.answered) * 1000) / 10 : null,
      avg_response_hours: answered?.avgResponseMs != null ? Math.round(answered.avgResponseMs / 360000) / 10 : null,
      // From the client budgets of completed bookings (the platform does not see the final fee).
      estimated_earnings: facets.byMonth.reduce((sum, m) => sum + m.earnings, 0),
      deposits_received: (deposits?.total ?? 0) / 100,
      deposits_refunded: (deposits?.refunded ?? 0) / 100,
    },
    by_month: monthKeys(from, months).map((month) => {
      const m = monthMap.get(month);
      return { month, requests: m?.requests ?? 0, accepted: m?.accepted ?? 0, completed: m?.completed ?? 0, earnings: m?.earnings ?? 0 };
    }),
    by_event_type: facets.byEventType.map((e) => ({ event_type: e._id, requests: e.n })),
    reviews: { average: profile?.rating_avg ?? null, count: profile?.reviews_count ?? 0, breakdown },
    generated_at: now,
  };

  await cache.set(key, result, TTL.analytics);
  return result;
}
