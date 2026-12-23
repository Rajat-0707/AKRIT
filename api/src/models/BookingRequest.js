import mongoose from 'mongoose';

export const EVENT_TYPES = ['wedding', 'corporate', 'birthday', 'concert', 'festival', 'private', 'other'];
export const BOOKING_STATUSES = ['pending', 'accepted', 'rejected', 'completed', 'cancelled', 'expired'];
// Statuses in which a request still "holds" the artist for that date.
export const ACTIVE_STATUSES = ['pending', 'accepted'];
export const PAYMENT_STATUSES = ['none', 'due', 'paid', 'refund_pending', 'refunded', 'partially_refunded'];

const BookingRequestSchema = new mongoose.Schema(
  {
    client_id: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    artist_id: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    event_type: { type: String, enum: EVENT_TYPES, required: true },
    // Always midnight UTC of the event day, so "same date" is an exact match.
    event_date: { type: Date, required: true },
    event_location: { type: String, required: true, trim: true, maxlength: 200 },
    budget: { type: Number, min: 0 },
    message: { type: String, required: true, trim: true, maxlength: 2000 },
    status: { type: String, enum: BOOKING_STATUSES, default: 'pending' },
    // true while pending or accepted; used by the per-client unique index below.
    is_active: { type: Boolean, default: true },
    // true once the artist has accepted (and after completion): the artist is
    // taken that day. A unique index makes a double booking impossible.
    holds_date: { type: Boolean, default: false },
    artist_response: { type: String, trim: true, maxlength: 1000 },
    client_name: { type: String, trim: true, maxlength: 80 },
    client_email: { type: String, trim: true, lowercase: true, maxlength: 254 },
    client_phone: { type: String, trim: true, maxlength: 20 },

    // Advance the client pays after the artist accepts (rupees). 0 = none asked.
    deposit_amount: { type: Number, min: 0, default: 0 },
    payment_status: { type: String, enum: PAYMENT_STATUSES, default: 'none' },

    cancelled_by: { type: String, enum: ['client', 'artist', 'system'] },
    cancel_reason: { type: String, trim: true, maxlength: 500 },
    responded_at: { type: Date },
    completed_at: { type: Date },
    cancelled_at: { type: Date },
    expired_at: { type: Date },
    // Declined by the system because the artist accepted another booking that day.
    auto_declined: { type: Boolean },
    reminder_sent_at: { type: Date },
    reviewed: { type: Boolean, default: false },
  },
  { timestamps: true }
);

// "My requests" and "Received bookings" lists, newest first.
BookingRequestSchema.index({ client_id: 1, createdAt: -1 });
BookingRequestSchema.index({ artist_id: 1, createdAt: -1 });
// An artist's bookings by status and date (calendar, analytics, auto-reject).
BookingRequestSchema.index({ artist_id: 1, status: 1, event_date: 1 });
// Background jobs: stale pending requests, tomorrow's reminders.
BookingRequestSchema.index({ status: 1, event_date: 1 });
// One open request per client, artist and date, enforced by the database, so
// two quick clicks cannot create two requests.
BookingRequestSchema.index(
  { client_id: 1, artist_id: 1, event_date: 1 },
  { unique: true, partialFilterExpression: { is_active: true }, name: 'one_active_request_per_date' }
);
// One confirmed booking per artist per day. Accepting a second one fails at the
// database, even if two accepts happen at the same moment.
BookingRequestSchema.index(
  { artist_id: 1, event_date: 1 },
  { unique: true, partialFilterExpression: { holds_date: true }, name: 'one_confirmed_booking_per_artist_day' }
);

export default mongoose.model('BookingRequest', BookingRequestSchema);
