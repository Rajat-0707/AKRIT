import mongoose from 'mongoose';
import Review from '../models/Review.js';
import BookingRequest from '../models/BookingRequest.js';
import ArtistProfile from '../models/ArtistProfile.js';
import User from '../models/User.js';
import { conflict, forbidden, notFound } from '../lib/errors.js';
import { invalidateArtist } from './artistService.js';
import { notify } from './notificationService.js';

const toJson = (r) => ({
  id: r._id,
  booking_id: r.booking_id,
  rating: r.rating,
  comment: r.comment ?? null,
  client_name: r.client_id?.name ?? 'Client',
  artist_reply: r.artist_reply ?? null,
  replied_at: r.replied_at ?? null,
  created_at: r.createdAt,
  ...(r.hidden !== undefined && { hidden: r.hidden }),
});

// Recomputed from the reviews themselves (not +1/-1 counters), so the stored
// average can never drift, even when an admin hides a review.
export async function recomputeRating(artistId) {
  const [stats] = await Review.aggregate([
    { $match: { artist_id: new mongoose.Types.ObjectId(String(artistId)), hidden: false } },
    { $group: { _id: null, avg: { $avg: '$rating' }, count: { $sum: 1 } } },
  ]);
  await ArtistProfile.updateOne(
    { user_id: artistId },
    stats
      ? { $set: { rating_avg: Math.round(stats.avg * 10) / 10, reviews_count: stats.count } }
      : { $unset: { rating_avg: '' }, $set: { reviews_count: 0 } }
  );
  await invalidateArtist(String(artistId));
}

export async function create(clientId, bookingId, { rating, comment }) {
  const booking = await BookingRequest.findById(bookingId).lean();
  if (!booking) throw notFound('Booking not found');
  if (String(booking.client_id) !== clientId) throw forbidden('Only the client of this booking can review it');
  if (booking.status !== 'completed') throw conflict('You can review a booking only after it is completed');

  let review;
  try {
    review = await Review.create({ booking_id: booking._id, artist_id: booking.artist_id, client_id: clientId, rating, comment });
  } catch (err) {
    if (err.code === 11000) throw conflict('You already reviewed this booking');
    throw err;
  }
  await BookingRequest.updateOne({ _id: booking._id }, { $set: { reviewed: true } });
  await recomputeRating(booking.artist_id);
  await notify(booking.artist_id, {
    type: 'new_review',
    title: `New ${rating}-star review`,
    body: comment ? `"${comment.slice(0, 200)}"` : 'A client rated your performance.',
    data: { review_id: review._id, booking_id: booking._id },
    email: true,
    link: '/artist-dashboard',
  });
  return toJson(await review.populate('client_id', 'name'));
}

export async function listForArtist(artistId, { page, limit }) {
  if (!(await User.exists({ _id: artistId, role: 'artist' }))) throw notFound('Artist not found');
  const match = { artist_id: new mongoose.Types.ObjectId(artistId), hidden: false };
  const [items, [summary]] = await Promise.all([
    Review.find(match).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).populate('client_id', 'name').lean(),
    Review.aggregate([
      { $match: match },
      {
        $facet: {
          totals: [{ $group: { _id: null, avg: { $avg: '$rating' }, count: { $sum: 1 } } }],
          stars: [{ $group: { _id: '$rating', n: { $sum: 1 } } }],
        },
      },
    ]),
  ]);
  const breakdown = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
  for (const s of summary.stars) breakdown[s._id] = s.n;
  const totals = summary.totals[0];
  return {
    average: totals ? Math.round(totals.avg * 10) / 10 : null,
    count: totals?.count ?? 0,
    breakdown,
    items: items.map((r) => toJson({ ...r, hidden: undefined })),
    page,
    limit,
  };
}

export async function reply(artistId, reviewId, text) {
  const review = await Review.findOneAndUpdate(
    { _id: reviewId, artist_id: artistId },
    { $set: { artist_reply: text, replied_at: new Date() } },
    { new: true }
  )
    .populate('client_id', 'name')
    .lean();
  if (!review) {
    if (await Review.exists({ _id: reviewId })) throw forbidden('You can only reply to reviews of your own bookings');
    throw notFound('Review not found');
  }
  await notify(review.client_id._id, {
    type: 'review_reply',
    title: 'The artist replied to your review',
    body: text.slice(0, 300),
    data: { review_id: review._id },
  });
  return toJson(review);
}

export async function setHidden(reviewId, hidden) {
  const review = await Review.findByIdAndUpdate(reviewId, { $set: { hidden } }, { new: true }).lean();
  if (!review) throw notFound('Review not found');
  await recomputeRating(review.artist_id);
  return review;
}
