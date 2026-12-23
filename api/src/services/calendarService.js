import ArtistBlock from '../models/ArtistBlock.js';
import BookingRequest from '../models/BookingRequest.js';
import User from '../models/User.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { addDays, startOfUtcDay, toDayString } from '../lib/dates.js';

// An artist is unavailable on a day when they blocked it, or when they already
// accepted a booking for it (holds_date). The second rule is also enforced by a
// unique index on bookings, so it holds even under concurrent requests.

export async function dayStatus(artistId, day) {
  const [blocked, booked] = await Promise.all([
    ArtistBlock.exists({ artist_id: artistId, date: day }),
    BookingRequest.exists({ artist_id: artistId, event_date: day, holds_date: true }),
  ]);
  return { blocked: Boolean(blocked), booked: Boolean(booked) };
}

function range(from, to) {
  const start = from ?? startOfUtcDay();
  const end = to ?? addDays(start, 90);
  if (end < start) throw badRequest('"to" must be on or after "from"');
  if (end - start > 366 * 24 * 3600 * 1000) throw badRequest('The date range can be at most one year');
  return { start, end };
}

// Public: which days the artist cannot take. No booking details are shown.
export async function publicCalendar(artistId, { from, to }) {
  const artist = await User.exists({ _id: artistId, role: 'artist', status: { $ne: 'banned' } });
  if (!artist) throw notFound('Artist not found');
  const { start, end } = range(from, to);

  const [blocks, booked] = await Promise.all([
    ArtistBlock.find({ artist_id: artistId, date: { $gte: start, $lte: end } }).select('date').lean(),
    BookingRequest.find({ artist_id: artistId, holds_date: true, event_date: { $gte: start, $lte: end } }).select('event_date').lean(),
  ]);
  const days = new Map();
  for (const b of blocks) days.set(toDayString(b.date), 'blocked');
  for (const b of booked) days.set(toDayString(b.event_date), 'booked');

  return {
    from: toDayString(start),
    to: toDayString(end),
    unavailable: [...days].sort().map(([date, reason]) => ({ date, reason })),
  };
}

// The artist's own blocked days, with their notes.
export async function listBlocks(artistId, { from, to }) {
  const { start, end } = range(from, to);
  const blocks = await ArtistBlock.find({ artist_id: artistId, date: { $gte: start, $lte: end } }).sort({ date: 1 }).lean();
  return blocks.map((b) => ({ date: toDayString(b.date), reason: b.reason ?? null }));
}

export async function blockDays(artistId, days, reason) {
  const unique = [...new Set(days.map((d) => d.getTime()))].map((t) => new Date(t));
  if (unique.some((d) => d < startOfUtcDay())) throw badRequest('Past dates cannot be blocked');

  const clashes = await BookingRequest.find({ artist_id: artistId, holds_date: true, event_date: { $in: unique } })
    .select('event_date')
    .lean();
  if (clashes.length) {
    throw conflict(`You have confirmed bookings on: ${clashes.map((c) => toDayString(c.event_date)).join(', ')}`);
  }

  try {
    await ArtistBlock.insertMany(
      unique.map((date) => ({ artist_id: artistId, date, reason })),
      { ordered: false }
    );
  } catch (err) {
    // Days that were already blocked are fine to skip.
    if (err.code !== 11000 && !err.writeErrors?.every((e) => e.code === 11000)) throw err;
  }
  return unique.map(toDayString);
}

export async function unblockDay(artistId, day) {
  const { deletedCount } = await ArtistBlock.deleteOne({ artist_id: artistId, date: day });
  if (!deletedCount) throw notFound('That day is not blocked');
}
