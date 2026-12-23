import BookingRequest, { ACTIVE_STATUSES } from '../models/BookingRequest.js';
import User from '../models/User.js';
import ArtistProfile from '../models/ArtistProfile.js';
import Payment from '../models/Payment.js';
import { config } from '../config.js';
import { cache, keys, TTL } from '../lib/redis.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { daysUntil, startOfUtcDay, toDayString } from '../lib/dates.js';
import { dayStatus } from './calendarService.js';
import { notify } from './notificationService.js';
import { startRefund } from './paymentService.js';

// The booking state machine. A status can only be reached from the states
// listed here; anything else is refused with 409.
//
//   pending --accept (artist)--> accepted --complete (artist, on/after the day)--> completed
//   pending --reject (artist)--> rejected
//   pending --cancel (client)--> cancelled
//   accepted --cancel (client or artist)--> cancelled   (deposit refunded by policy)
//   pending --no answer / date passed (system job)--> expired
const ARTIST_TRANSITIONS = {
  accepted: ['pending'],
  rejected: ['pending'],
  completed: ['accepted'],
};
const CANCELLABLE_FROM = { client: ['pending', 'accepted'], artist: ['accepted'] };
const TIMESTAMP_FIELD = { accepted: 'responded_at', rejected: 'responded_at', completed: 'completed_at' };

const ARTIST_FIELDS = 'name email category city';
const CLIENT_FIELDS = 'name email phone';
const DUPLICATE_MESSAGE = 'You already have an open request with this artist for this date';

export async function invalidateLists(clientId, artistId) {
  await cache.del(keys.clientBookings(String(clientId)), keys.artistBookings(String(artistId)));
}

const rupees = (n) => `Rs ${Number(n).toLocaleString('en-IN')}`;

export async function create(clientId, data) {
  const [artist, profile, client] = await Promise.all([
    User.findOne({ _id: data.artist_id, role: 'artist', status: { $ne: 'banned' } }).select('_id').lean(),
    ArtistProfile.findOne({ user_id: data.artist_id }).select('availability_status').lean(),
    User.findById(clientId).select('name email phone').lean(),
  ]);
  if (!artist) throw notFound('Artist not found');
  if (!client) throw notFound('Your account no longer exists');
  if (String(artist._id) === String(clientId)) throw badRequest('You cannot book yourself');
  if (profile?.availability_status === 'unavailable') throw conflict('This artist is not taking bookings right now');

  const day = await dayStatus(data.artist_id, data.event_date);
  if (day.booked) throw conflict('The artist is already booked on this date');
  if (day.blocked) throw conflict('The artist is not available on this date');

  const duplicate = await BookingRequest.exists({
    client_id: clientId,
    artist_id: data.artist_id,
    event_date: data.event_date,
    status: { $in: ACTIVE_STATUSES },
  });
  if (duplicate) throw conflict(DUPLICATE_MESSAGE);

  let booking;
  try {
    booking = await BookingRequest.create({
      client_id: clientId,
      artist_id: data.artist_id,
      event_type: data.event_type,
      event_date: data.event_date,
      event_location: data.event_location,
      budget: data.budget,
      message: data.message,
      // Contact details default to the client's own account details.
      client_name: data.client_name ?? client.name,
      client_email: data.client_email ?? client.email,
      client_phone: data.client_phone ?? client.phone,
    });
  } catch (err) {
    // Two requests at the same moment: the unique index lets only one through.
    if (err.code === 11000) throw conflict(DUPLICATE_MESSAGE);
    throw err;
  }

  await invalidateLists(clientId, data.artist_id);
  await notify(data.artist_id, {
    type: 'booking_request',
    title: 'New booking request',
    body: `${client.name || 'A client'} wants to book you for a ${data.event_type} on ${toDayString(data.event_date)} in ${data.event_location}.`,
    data: { booking_id: booking._id },
    email: true,
    link: '/received-bookings',
  });

  await booking.populate([
    { path: 'artist_id', select: 'name email' },
    { path: 'client_id', select: 'name email' },
  ]);
  return booking;
}

export async function listForClient(clientId) {
  const key = keys.clientBookings(clientId);
  const cached = await cache.get(key);
  if (cached) return cached;
  const bookings = await BookingRequest.find({ client_id: clientId })
    .populate('artist_id', ARTIST_FIELDS)
    .sort({ createdAt: -1 })
    .lean();
  await cache.set(key, bookings, TTL.bookings);
  return bookings;
}

export async function listForArtist(artistId) {
  const key = keys.artistBookings(artistId);
  const cached = await cache.get(key);
  if (cached) return cached;
  const bookings = await BookingRequest.find({ artist_id: artistId })
    .populate('client_id', CLIENT_FIELDS)
    .sort({ createdAt: -1 })
    .lean();
  await cache.set(key, bookings, TTL.bookings);
  return bookings;
}

// Loads a booking and checks the user is its client or artist (admins may look too).
export async function loadForParticipant(user, bookingId) {
  const booking = await BookingRequest.findById(bookingId).lean();
  if (!booking) throw notFound('Booking not found');
  const role =
    String(booking.client_id) === user.id ? 'client' : String(booking.artist_id) === user.id ? 'artist' : null;
  if (!role && user.role !== 'admin') throw forbidden('Not authorized to view this booking');
  return { booking, role };
}

export async function getForParticipant(user, bookingId) {
  // Ownership is checked on the raw ids first. Checking after populate would
  // crash if the other user had been deleted (the populated field is null).
  const { booking } = await loadForParticipant(user, bookingId);
  await BookingRequest.populate(booking, [
    { path: 'artist_id', select: ARTIST_FIELDS },
    { path: 'client_id', select: CLIENT_FIELDS },
  ]);
  return booking;
}

// Why an atomic update did not match: missing, someone else's, or wrong state.
async function explainNoMatch(bookingId, ownerField, userId, wanted) {
  const existing = await BookingRequest.findById(bookingId).select(`${ownerField} status event_date`).lean();
  if (!existing) throw notFound('Booking not found');
  if (String(existing[ownerField]) !== userId) throw forbidden('Not authorized to update this booking');
  if (wanted === 'completed' && existing.status === 'accepted') {
    throw conflict('A booking can only be marked completed on or after the event date');
  }
  throw conflict(`This booking is ${existing.status} and cannot be ${wanted === 'cancelled' ? 'cancelled' : `changed to ${wanted}`}`);
}

async function depositFor(booking, requested, artistId) {
  if (requested !== undefined) {
    if (booking.budget != null && requested > booking.budget) throw badRequest('The deposit cannot be more than the client budget');
    return requested;
  }
  if (!booking.budget) return 0;
  const profile = await ArtistProfile.findOne({ user_id: artistId }).select('deposit_percent').lean();
  return Math.round((booking.budget * (profile?.deposit_percent || 0)) / 100);
}

export async function updateStatus(artistId, bookingId, { status, artist_response, deposit_amount }) {
  // The current state is part of the update filter, so the check and the write
  // happen in one atomic step: two clicks cannot both accept, and an artist
  // cannot reopen a cancelled request.
  const filter = { _id: bookingId, artist_id: artistId, status: { $in: ARTIST_TRANSITIONS[status] } };
  if (status === 'completed') filter.event_date = { $lte: new Date() };

  const set = { status, [TIMESTAMP_FIELD[status]]: new Date() };
  if (artist_response !== undefined) set.artist_response = artist_response;

  if (status === 'accepted') {
    const current = await BookingRequest.findOne({ _id: bookingId, artist_id: artistId }).lean();
    if (current?.status === 'pending') {
      if (current.event_date < startOfUtcDay()) throw conflict('The event date has passed; this request can no longer be accepted');
      if ((await dayStatus(artistId, current.event_date)).blocked) {
        throw conflict('You blocked this date in your calendar. Unblock it first to accept.');
      }
      set.deposit_amount = await depositFor(current, deposit_amount, artistId);
      set.payment_status = set.deposit_amount > 0 ? 'due' : 'none';
    }
    set.holds_date = true; // the unique index refuses a second confirmed booking that day
  }
  if (status === 'rejected') Object.assign(set, { is_active: false });
  if (status === 'completed') Object.assign(set, { is_active: false });

  let booking;
  try {
    booking = await BookingRequest.findOneAndUpdate(filter, { $set: set }, { new: true, runValidators: true }).lean();
  } catch (err) {
    if (err.code === 11000) throw conflict('You already have a confirmed booking on this date');
    throw err;
  }
  if (!booking) await explainNoMatch(bookingId, 'artist_id', artistId, status);

  await invalidateLists(booking.client_id, artistId);
  const day = toDayString(booking.event_date);

  if (status === 'accepted') {
    await declineOtherRequests(booking);
    await notify(booking.client_id, {
      type: 'booking_accepted',
      title: 'Your booking was accepted',
      body:
        booking.deposit_amount > 0
          ? `The artist accepted your ${booking.event_type} on ${day}. Pay the ${rupees(booking.deposit_amount)} deposit to confirm.`
          : `The artist accepted your ${booking.event_type} on ${day}.`,
      data: { booking_id: booking._id },
      email: true,
      link: '/my-requests',
    });
  } else if (status === 'rejected') {
    await notify(booking.client_id, {
      type: 'booking_rejected',
      title: 'Your booking request was declined',
      body: booking.artist_response || `The artist cannot take your event on ${day}.`,
      data: { booking_id: booking._id },
      email: true,
      link: '/my-requests',
    });
  } else if (status === 'completed') {
    await notify(booking.client_id, {
      type: 'booking_completed',
      title: 'How was the event?',
      body: 'Your booking is complete. Leave a review to help other clients.',
      data: { booking_id: booking._id },
      email: true,
      link: '/my-requests',
    });
  }
  return booking;
}

// Once the artist is booked for a day, every other pending request for that
// day is declined automatically, and those clients are told.
async function declineOtherRequests(accepted) {
  const others = await BookingRequest.find({
    artist_id: accepted.artist_id,
    event_date: accepted.event_date,
    status: 'pending',
    _id: { $ne: accepted._id },
  })
    .select('_id')
    .lean();

  for (const { _id } of others) {
    const declined = await BookingRequest.findOneAndUpdate(
      { _id, status: 'pending' },
      {
        $set: {
          status: 'rejected',
          is_active: false,
          auto_declined: true,
          responded_at: new Date(),
          artist_response: 'The artist is already booked on this date.',
        },
      },
      { new: true }
    ).lean();
    if (!declined) continue;
    await invalidateLists(declined.client_id, declined.artist_id);
    await notify(declined.client_id, {
      type: 'booking_rejected',
      title: 'The artist is booked on your date',
      body: `Your request for ${toDayString(declined.event_date)} was closed because the artist took another booking that day.`,
      data: { booking_id: declined._id },
      email: true,
      link: '/my-requests',
    });
  }
}

// Client: pending or accepted. Artist: accepted only (a pending request is rejected instead).
// Deposit policy when an accepted, paid booking is cancelled:
//   artist cancels                                   -> full refund
//   client cancels >= FULL_REFUND_DAYS_BEFORE ahead  -> full refund
//   client cancels later                             -> no refund
export async function cancel(user, bookingId, reason) {
  const by = user.role === 'artist' ? 'artist' : 'client';
  const ownerField = by === 'artist' ? 'artist_id' : 'client_id';

  const before = await BookingRequest.findOneAndUpdate(
    { _id: bookingId, [ownerField]: user.id, status: { $in: CANCELLABLE_FROM[by] } },
    {
      $set: {
        status: 'cancelled',
        is_active: false,
        holds_date: false,
        cancelled_by: by,
        cancelled_at: new Date(),
        ...(reason && { cancel_reason: reason }),
      },
    },
    { new: false } // the old document: we need to know what it was cancelled from
  ).lean();
  if (!before) await explainNoMatch(bookingId, ownerField, user.id, 'cancelled');

  let refund = null;
  if (before.status === 'accepted' && before.payment_status === 'paid') {
    const fullRefund = by === 'artist' || daysUntil(before.event_date) >= config.payments.fullRefundDaysBefore;
    const payment = await Payment.findOne({ booking_id: before._id, status: 'paid' }).lean();
    if (fullRefund && payment) {
      await startRefund(payment);
      refund = { amount: payment.amount / 100, status: 'refund_pending' };
    } else {
      refund = { amount: 0, status: 'kept', reason: `Cancelled less than ${config.payments.fullRefundDaysBefore} days before the event` };
    }
  }

  await invalidateLists(before.client_id, before.artist_id);
  const otherParty = by === 'artist' ? before.client_id : before.artist_id;
  await notify(otherParty, {
    type: 'booking_cancelled',
    title: `Booking cancelled by the ${by}`,
    body: `The ${before.event_type} on ${toDayString(before.event_date)} was cancelled.${reason ? ` Reason: ${reason}` : ''}`,
    data: { booking_id: before._id },
    email: true,
    link: by === 'artist' ? '/my-requests' : '/received-bookings',
  });

  const booking = await BookingRequest.findById(before._id).lean();
  return { booking, refund };
}
