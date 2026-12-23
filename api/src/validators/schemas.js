import { z } from 'zod';
import { EVENT_TYPES } from '../models/BookingRequest.js';
import { AVAILABILITY } from '../models/ArtistProfile.js';

// Every request body and query string is checked here before it reaches a
// controller. Forms send "" for empty inputs, so blank values count as "not sent".

const blankToUndefined = (v) => (v === null || v === undefined || (typeof v === 'string' && v.trim() === '') ? undefined : v);

const isHttpUrl = (v) => {
  try {
    return ['http:', 'https:'].includes(new URL(v).protocol);
  } catch {
    return false;
  }
};

const optionalText = (label, max) =>
  z.preprocess(blankToUndefined, z.string({ error: `${label} must be text` }).trim().max(max, `${label} must be at most ${max} characters`).optional());

const requiredText = (label, min, max) =>
  z
    .string({ error: `${label} is required` })
    .trim()
    .min(min, min === 1 ? `${label} is required` : `${label} must be at least ${min} characters`)
    .max(max, `${label} must be at most ${max} characters`);

const optionalPhone = z.preprocess(
  blankToUndefined,
  z.string().trim().regex(/^\+?[\d\s-]{7,20}$/, 'Phone number is not valid').optional()
);

const optionalHttpUrl = (label) =>
  z.preprocess(blankToUndefined, z.string().trim().max(500).refine(isHttpUrl, `${label} must be an http(s) link`).optional());

const email = (label = 'Email') =>
  z.preprocess(
    (v) => (typeof v === 'string' ? v.trim().toLowerCase() : v),
    z.string({ error: `${label} is required` }).max(254, `${label} is too long`).pipe(z.email({ error: `${label} is not valid` }))
  );

const optionalEmail = (label) => z.preprocess(blankToUndefined, email(label).optional());

export const objectId = (label = 'id') =>
  z.string({ error: `${label} is required` }).regex(/^[a-f\d]{24}$/i, `${label} is not a valid id`);

// "" or missing -> undefined, numbers and numeric strings -> number, anything else fails.
const optionalMoney = (label) =>
  z.preprocess(
    (v) => (blankToUndefined(v) === undefined ? undefined : Number(v)),
    z.number({ error: `${label} must be a number` }).min(0, `${label} cannot be negative`).max(1e9, `${label} is too large`).optional()
  );

// ---------- auth ----------

export const registerSchema = z.object({
  role: z.enum(['artist', 'client'], { error: 'Invalid role' }),
  email: email(),
  // bcrypt only uses the first 72 bytes of a password.
  password: z
    .string({ error: 'Password is required' })
    .min(8, 'Password must be at least 8 characters')
    .max(72, 'Password must be at most 72 characters'),
  name: optionalText('Name', 80),
  phone: optionalPhone,
  category: optionalText('Category', 60),
  city: optionalText('City', 80),
  portfolio_url: optionalHttpUrl('Portfolio URL'),
  business_type: optionalText('Business type', 80),
  address_line: optionalText('Address', 200),
  state_region: optionalText('State', 80),
  postal_code: optionalText('Postal code', 20),
  country: optionalText('Country', 60),
});

export const loginSchema = z.object({
  email: z.preprocess(
    (v) => (typeof v === 'string' ? v.trim().toLowerCase() : v),
    z.string({ error: 'Email and password are required' }).min(1, 'Email and password are required').max(254)
  ),
  password: z.string({ error: 'Email and password are required' }).min(1, 'Email and password are required').max(200, 'Invalid credentials'),
  role: z.preprocess(blankToUndefined, z.enum(['artist', 'client'], { error: 'Invalid role' }).optional()),
});

const optionalNumberInRange = (label, min, max) =>
  z.preprocess(
    (v) => (blankToUndefined(v) === undefined ? undefined : Number(v)),
    z.number({ error: `${label} must be a number` }).min(min, `${label} must be between ${min} and ${max}`).max(max, `${label} must be between ${min} and ${max}`).optional()
  );

// "YYYY-MM-DD" (or any date string) -> Date at midnight UTC of that day.
const toUtcDay = (v) => {
  if (typeof v !== 'string' || v.trim() === '') return v;
  const d = new Date(v.trim());
  return Number.isNaN(d.getTime()) ? d : new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
};
const day = (label) =>
  z.preprocess(
    toUtcDay,
    z.date({ error: `${label} must be a date (YYYY-MM-DD)` }).refine((d) => !Number.isNaN(d.getTime()), `${label} must be a date (YYYY-MM-DD)`)
  );
const optionalDay = (label) => z.preprocess(blankToUndefined, day(label).optional());

const pageQuery = {
  page: z.preprocess((v) => {
    const n = Math.trunc(Number(v));
    return Number.isFinite(n) && n > 0 ? Math.min(n, 1000) : 1;
  }, z.number()),
  limit: z.preprocess((v) => {
    const n = Math.trunc(Number(v));
    return Number.isFinite(n) && n > 0 ? Math.min(n, 100) : 20;
  }, z.number()),
};
export const pageSchema = z.object(pageQuery);

// ---------- artists ----------

// For updates, "" means "clear this field", so it is kept instead of dropped.
const clearableText = (label, max) =>
  z.preprocess((v) => (v === null ? '' : v), z.string({ error: `${label} must be text` }).trim().max(max, `${label} must be at most ${max} characters`).optional());

// null or "" clears a coordinate; missing leaves it alone.
const clearableCoordinate = (label, limit) =>
  z.preprocess(
    (v) => (v === undefined ? undefined : v === null || (typeof v === 'string' && v.trim() === '') ? null : Number(v)),
    z.number({ error: `${label} must be a number` }).min(-limit, `${label} must be between -${limit} and ${limit}`).max(limit, `${label} must be between -${limit} and ${limit}`).nullable().optional()
  );

// null or "" clears a budget; missing leaves it alone.
const clearableMoney = (label) =>
  z.preprocess(
    (v) => (v === undefined ? undefined : v === null || (typeof v === 'string' && v.trim() === '') ? null : Number(v)),
    z.number({ error: `${label} must be a number` }).min(0, `${label} cannot be negative`).max(1e9, `${label} is too large`).nullable().optional()
  );

export const artistUpdateSchema = z.object({
  // A blank name means "no change" (the dashboard always sends the field).
  name: optionalText('Name', 80),
  city: clearableText('City', 80),
  service: clearableText('Service', 60),
  bio: clearableText('Bio', 2000),
  img: z.preprocess((v) => (v === null ? '' : v), z.string().max(500, 'Image URL is too long').optional()),
  budget_min: clearableMoney('budget_min'),
  budget_max: clearableMoney('budget_max'),
  availability: z.enum(AVAILABILITY, { error: 'Invalid availability value' }).optional(),
  latitude: clearableCoordinate('latitude', 90),
  longitude: clearableCoordinate('longitude', 180),
  deposit_percent: z.preprocess(
    (v) => (blankToUndefined(v) === undefined ? undefined : Number(v)),
    z.number({ error: 'deposit_percent must be a number' }).min(0, 'deposit_percent must be 0 to 100').max(100, 'deposit_percent must be 0 to 100').optional()
  ),
});

export const artistSearchSchema = z
  .object({
    q: optionalText('Search text', 100),
    service: optionalText('Service', 60),
    location: optionalText('Location', 80),
    minBudget: optionalMoney('minBudget'),
    maxBudget: optionalMoney('maxBudget'),
    // Out-of-range values are clamped, not rejected (the profile page asks for 200).
    limit: z.preprocess((v) => {
      const n = Math.trunc(Number(v));
      return Number.isFinite(n) && n > 0 ? Math.min(n, 100) : 50;
    }, z.number()),
    offset: z.preprocess((v) => {
      const n = Math.trunc(Number(v));
      return Number.isFinite(n) && n > 0 ? Math.min(n, 10000) : 0;
    }, z.number()),
    available: z.preprocess(blankToUndefined, z.enum(['true', 'false'], { error: 'available must be true or false' }).optional()),
    verified: z.preprocess(blankToUndefined, z.enum(['true', 'false'], { error: 'verified must be true or false' }).optional()),
    sort: z.preprocess(
      blankToUndefined,
      z.enum(['newest', 'rating', 'price_low', 'price_high', 'distance'], { error: 'sort must be newest, rating, price_low, price_high or distance' }).optional()
    ),
    // "Near me": lat + lng, within radiusKm (default 25 km).
    lat: optionalNumberInRange('lat', -90, 90),
    lng: optionalNumberInRange('lng', -180, 180),
    // Up to 2000 km: wedding artists often travel across states.
    radiusKm: z.preprocess((v) => (blankToUndefined(v) === undefined ? 25 : Number(v)), z.number({ error: 'radiusKm must be a number' }).min(1, 'radiusKm must be 1 to 2000').max(2000, 'radiusKm must be 1 to 2000')),
  })
  .refine((d) => d.minBudget === undefined || d.maxBudget === undefined || d.minBudget <= d.maxBudget, {
    message: 'minBudget cannot exceed maxBudget',
    path: ['minBudget'],
  })
  .refine((d) => (d.lat === undefined) === (d.lng === undefined), { message: 'Send both lat and lng', path: ['lat'] });

// ---------- bookings ----------

function startOfTodayUtc() {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  return d;
}

export const createBookingSchema = z.object({
  artist_id: objectId('artist_id'),
  event_type: z.preprocess(
    (v) => (typeof v === 'string' ? v.trim().toLowerCase() : v),
    z.enum(EVENT_TYPES, { error: `event_type must be one of: ${EVENT_TYPES.join(', ')}` })
  ),
  // Stored as midnight UTC of the day, so "same day" comparisons are exact.
  event_date: z.preprocess(
    toUtcDay,
    z
      .date({ error: 'event_date must be a valid date' })
      .refine((d) => !Number.isNaN(d.getTime()), 'event_date must be a valid date')
      .refine((d) => d >= startOfTodayUtc(), 'event_date cannot be in the past')
      .refine((d) => d.getTime() <= Date.now() + 3 * 365 * 24 * 3600 * 1000, 'event_date is too far in the future')
  ),
  event_location: requiredText('event_location', 2, 200),
  budget: optionalMoney('budget'),
  message: requiredText('message', 1, 2000),
  client_name: optionalText('client_name', 80),
  client_email: optionalEmail('client_email'),
  client_phone: optionalPhone,
});

export const updateBookingStatusSchema = z
  .object({
    status: z.enum(['accepted', 'rejected', 'completed'], { error: 'Invalid status' }),
    artist_response: optionalText('artist_response', 1000),
    // Only when accepting: the advance the client must pay (rupees). If not sent,
    // the artist's default deposit_percent of the client's budget is used.
    deposit_amount: optionalMoney('deposit_amount'),
  })
  .refine((d) => d.deposit_amount === undefined || d.status === 'accepted', {
    message: 'deposit_amount can only be set when accepting',
    path: ['deposit_amount'],
  })
  .refine((d) => !d.deposit_amount || d.deposit_amount >= 1, { message: 'deposit_amount must be at least 1', path: ['deposit_amount'] });

export const cancelBookingSchema = z.object({ reason: optionalText('reason', 500) });

export const idParamSchema = z.object({ id: objectId('id') });

// ---------- calendar ----------

export const calendarQuerySchema = z.object({ from: optionalDay('from'), to: optionalDay('to') });

export const blockDaysSchema = z.object({
  dates: z.array(day('date'), { error: 'dates must be a list of dates' }).min(1, 'Send at least one date').max(366, 'At most 366 dates at once'),
  reason: optionalText('reason', 200),
});

export const dateParamSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'date must be YYYY-MM-DD').pipe(day('date')),
});

// ---------- reviews ----------

export const reviewSchema = z.object({
  rating: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() !== '' ? Number(v) : v),
    z.number({ error: 'rating must be a number from 1 to 5' }).int('rating must be a whole number').min(1, 'rating must be 1 to 5').max(5, 'rating must be 1 to 5')
  ),
  comment: optionalText('comment', 1000),
});

export const replySchema = z.object({ reply: requiredText('reply', 1, 1000) });

// ---------- chat ----------

export const messageSchema = z.object({ body: requiredText('Message', 1, 2000) });

export const messagesQuerySchema = z.object({
  before: z.preprocess(
    (v) => (blankToUndefined(v) === undefined ? undefined : new Date(v)),
    z.date({ error: 'before must be a date' }).refine((d) => !Number.isNaN(d.getTime()), 'before must be a date').optional()
  ),
  limit: z.preprocess((v) => {
    const n = Math.trunc(Number(v));
    return Number.isFinite(n) && n > 0 ? Math.min(n, 100) : 50;
  }, z.number()),
});

// ---------- notifications ----------

export const notificationsQuerySchema = z.object({
  ...pageQuery,
  unread: z.preprocess(blankToUndefined, z.enum(['true', 'false']).optional()),
});

// ---------- payments ----------

const gatewayId = (label) => z.string({ error: `${label} is required` }).trim().min(1, `${label} is required`).max(100);
export const verifyPaymentSchema = z.object({
  razorpay_order_id: gatewayId('razorpay_order_id'),
  razorpay_payment_id: gatewayId('razorpay_payment_id'),
  razorpay_signature: gatewayId('razorpay_signature'),
});

// ---------- analytics ----------

export const analyticsQuerySchema = z.object({
  months: z.preprocess((v) => {
    const n = Math.trunc(Number(v));
    return Number.isFinite(n) && n > 0 ? Math.min(n, 24) : 6;
  }, z.number()),
});

// ---------- admin ----------

const boolish = (label) =>
  z.preprocess((v) => (v === 'true' ? true : v === 'false' ? false : v), z.boolean({ error: `${label} must be true or false` }));

export const adminUsersQuerySchema = z.object({
  ...pageQuery,
  role: z.preprocess(blankToUndefined, z.enum(['artist', 'client', 'admin'], { error: 'Invalid role' }).optional()),
  status: z.preprocess(blankToUndefined, z.enum(['active', 'banned'], { error: 'Invalid status' }).optional()),
  q: optionalText('q', 100),
});

export const userStatusSchema = z
  .object({
    status: z.enum(['active', 'banned'], { error: 'status must be active or banned' }),
    reason: optionalText('reason', 500),
  })
  .refine((d) => d.status !== 'banned' || d.reason, { message: 'A reason is required to ban a user', path: ['reason'] });

export const verifyArtistSchema = z.object({ verified: boolish('verified') });
export const reviewVisibilitySchema = z.object({ hidden: boolish('hidden') });

export const adminBookingsQuerySchema = z.object({
  ...pageQuery,
  status: z.preprocess(blankToUndefined, z.enum(['pending', 'accepted', 'rejected', 'completed', 'cancelled', 'expired'], { error: 'Invalid status' }).optional()),
});

export const auditQuerySchema = z.object({
  ...pageQuery,
  target_id: z.preprocess(blankToUndefined, objectId('target_id').optional()),
});
