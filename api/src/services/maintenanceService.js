import BookingRequest from '../models/BookingRequest.js';
import { config } from '../config.js';
import { addDays, startOfUtcDay, toDayString } from '../lib/dates.js';
import { notify } from './notificationService.js';

// Hourly background job (BullMQ scheduler, or a timer when Redis is down).
// Each step updates one booking at a time with a status condition in the
// filter, so running it twice in parallel cannot act on a booking twice.

export async function runMaintenance(now = new Date()) {
  const expired = await expireStaleRequests(now);
  const reminded = await sendReminders(now);
  return { expired, reminded };
}

// Pending requests whose date has passed, or that nobody answered for N days.
async function expireStaleRequests(now) {
  const { invalidateLists } = await import('./bookingService.js');
  const cutoff = addDays(now, -config.jobs.expirePendingAfterDays);
  const stale = await BookingRequest.find({
    status: 'pending',
    $or: [{ event_date: { $lt: startOfUtcDay(now) } }, { createdAt: { $lt: cutoff } }],
  })
    .select('_id')
    .limit(500)
    .lean();

  let count = 0;
  for (const { _id } of stale) {
    const booking = await BookingRequest.findOneAndUpdate(
      { _id, status: 'pending' },
      { $set: { status: 'expired', is_active: false, expired_at: now } },
      { new: true }
    ).lean();
    if (!booking) continue;
    count++;
    await invalidateLists(booking.client_id, booking.artist_id);
    await notify(booking.client_id, {
      type: 'booking_expired',
      title: 'Your booking request expired',
      body: `The artist did not answer your request for ${toDayString(booking.event_date)}. You can book another artist.`,
      data: { booking_id: booking._id },
      email: true,
      link: '/my-requests',
    });
  }
  return count;
}

// Confirmed bookings happening within the next 24 hours, reminded once.
async function sendReminders(now) {
  const due = await BookingRequest.find({
    status: 'accepted',
    reminder_sent_at: null,
    event_date: { $gte: startOfUtcDay(now), $lte: addDays(now, 1) },
  })
    .select('_id')
    .limit(500)
    .lean();

  let count = 0;
  for (const { _id } of due) {
    const booking = await BookingRequest.findOneAndUpdate(
      { _id, status: 'accepted', reminder_sent_at: null },
      { $set: { reminder_sent_at: now } },
      { new: true }
    ).lean();
    if (!booking) continue;
    count++;
    const body = `Reminder: the ${booking.event_type} at ${booking.event_location} is on ${toDayString(booking.event_date)}.`;
    for (const [userId, link] of [
      [booking.client_id, '/my-requests'],
      [booking.artist_id, '/received-bookings'],
    ]) {
      await notify(userId, { type: 'booking_reminder', title: 'Your event is tomorrow', body, data: { booking_id: booking._id }, email: true, link });
    }
  }
  return count;
}
