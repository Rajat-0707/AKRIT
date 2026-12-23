import crypto from 'node:crypto';
import BookingRequest from '../models/BookingRequest.js';
import Payment from '../models/Payment.js';
import WebhookEvent from '../models/WebhookEvent.js';
import { config } from '../config.js';
import { AppError, badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { enqueue } from '../jobs/queue.js';
import { notify } from './notificationService.js';

// Deposit payments with Razorpay Checkout:
//   1. client  POST /bookings/:id/payments/order   -> server creates a Razorpay order
//   2. browser opens Razorpay Checkout with that order id and pays
//   3. client  POST /bookings/:id/payments/verify  -> server checks Razorpay's signature
//   4. Razorpay POST /payments/webhook             -> same result, even if the browser closed
// Steps 3 and 4 both end in markPaid(), which is idempotent: whichever arrives
// second changes nothing.
//
// Refunds go through the job queue (with retries), see startRefund/processRefund.

// ---------- gateways ----------

const razorpay = {
  async call(path, body) {
    const auth = Buffer.from(`${config.payments.keyId}:${config.payments.keySecret}`).toString('base64');
    const res = await fetch(`https://api.razorpay.com/v1${path}`, {
      method: 'POST',
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Razorpay ${path} failed: ${data?.error?.description || res.status}`);
    return data;
  },
  createOrder: ({ amount, receipt, notes }) => razorpay.call('/orders', { amount, currency: 'INR', receipt, notes }),
  refund: (paymentId, amount) => razorpay.call(`/payments/${paymentId}/refund`, { amount }),
};

// Local stand-in with the same shape. Never used in production.
const demo = {
  createOrder: async () => ({ id: `order_demo_${crypto.randomBytes(8).toString('hex')}` }),
  refund: async () => ({ id: `rfnd_demo_${crypto.randomBytes(8).toString('hex')}`, status: 'processed' }),
};

function gateway() {
  if (config.payments.mode === 'razorpay') return razorpay;
  if (config.payments.mode === 'demo') return demo;
  throw new AppError(503, 'Payments are not set up on this server');
}

// ---------- signatures ----------

const hmac = (secret, data) => crypto.createHmac('sha256', secret).update(data).digest('hex');

function sameSignature(expected, received) {
  const a = Buffer.from(expected);
  const b = Buffer.from(String(received || ''));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// What Razorpay Checkout returns as razorpay_signature (also used by tests and the demo).
export const checkoutSignature = (orderId, paymentId) => hmac(config.payments.keySecret, `${orderId}|${paymentId}`);
export const webhookSignature = (rawBody) => hmac(config.payments.webhookSecret, rawBody);

// ---------- order + verify ----------

export async function createOrder(clientId, bookingId) {
  const pay = gateway();
  const booking = await BookingRequest.findById(bookingId).lean();
  if (!booking) throw notFound('Booking not found');
  if (String(booking.client_id) !== clientId) throw forbidden('Not authorized to pay for this booking');
  if (booking.status !== 'accepted') throw conflict('Only an accepted booking can be paid');
  if (booking.payment_status === 'paid') throw conflict('The deposit is already paid');
  if (booking.payment_status !== 'due') throw conflict('No deposit is due for this booking');

  const amount = Math.round(booking.deposit_amount * 100);
  // Opening Checkout twice reuses the same order instead of creating a new one.
  let payment = await Payment.findOne({ booking_id: booking._id, status: 'created', amount }).sort({ createdAt: -1 }).lean();
  if (!payment) {
    const order = await pay.createOrder({
      amount,
      receipt: `booking_${booking._id}`,
      notes: { booking_id: String(booking._id) },
    });
    payment = await Payment.create({
      booking_id: booking._id,
      client_id: booking.client_id,
      artist_id: booking.artist_id,
      provider: config.payments.mode,
      order_id: order.id,
      amount,
    });
  }

  return {
    provider: config.payments.mode,
    key_id: config.payments.keyId,
    order_id: payment.order_id,
    amount: payment.amount,
    currency: payment.currency,
    booking_id: booking._id,
    description: `Deposit for ${booking.event_type} booking`,
  };
}

export async function verifyCheckout(clientId, bookingId, { razorpay_order_id, razorpay_payment_id, razorpay_signature }) {
  gateway();
  const payment = await Payment.findOne({ order_id: razorpay_order_id, booking_id: bookingId }).lean();
  if (!payment) throw notFound('Payment not found');
  if (String(payment.client_id) !== clientId) throw forbidden('Not authorized');
  if (!sameSignature(checkoutSignature(razorpay_order_id, razorpay_payment_id), razorpay_signature)) {
    throw badRequest('Payment signature is not valid');
  }
  return markPaid(razorpay_order_id, razorpay_payment_id);
}

async function markPaid(orderId, paymentId) {
  const payment = await Payment.findOneAndUpdate(
    { order_id: orderId, status: { $in: ['created', 'failed'] } },
    { $set: { status: 'paid', payment_id: paymentId, paid_at: new Date() } },
    { new: true }
  ).lean();
  if (!payment) {
    const existing = await Payment.findOne({ order_id: orderId }).lean();
    if (!existing) throw notFound('Payment not found');
    return existing; // already handled by the other path (verify or webhook)
  }

  const booking = await BookingRequest.findOneAndUpdate(
    { _id: payment.booking_id, status: 'accepted', payment_status: 'due' },
    { $set: { payment_status: 'paid' } },
    { new: true }
  ).lean();

  if (!booking) {
    // Paid after the booking was cancelled (or paid twice): give the money back.
    await startRefund(payment);
    return Payment.findById(payment._id).lean();
  }

  const { invalidateLists } = await import('./bookingService.js');
  await invalidateLists(booking.client_id, booking.artist_id);
  const amount = `Rs ${(payment.amount / 100).toLocaleString('en-IN')}`;
  await notify(booking.artist_id, {
    type: 'payment_received',
    title: 'Deposit received',
    body: `The client paid the ${amount} deposit. The booking is confirmed.`,
    data: { booking_id: booking._id },
    email: true,
    link: '/received-bookings',
  });
  await notify(booking.client_id, {
    type: 'payment_received',
    title: 'Payment successful',
    body: `We received your ${amount} deposit (payment ${paymentId}). Your booking is confirmed.`,
    data: { booking_id: booking._id },
    email: true,
    link: '/my-requests',
  });
  return Payment.findById(payment._id).lean();
}

// ---------- webhook ----------

export async function handleWebhook(rawBody, signature, eventIdHeader) {
  gateway();
  if (!sameSignature(webhookSignature(rawBody), signature)) throw badRequest('Invalid webhook signature');

  let event;
  try {
    event = JSON.parse(rawBody.toString('utf8'));
  } catch {
    throw badRequest('Invalid webhook body');
  }
  const eventId = eventIdHeader || crypto.createHash('sha256').update(rawBody).digest('hex');

  try {
    await WebhookEvent.create({ event_id: eventId, event: String(event.event || 'unknown') });
  } catch (err) {
    if (err.code === 11000) return { duplicate: true };
    throw err;
  }

  try {
    const entity = event.payload?.payment?.entity;
    switch (event.event) {
      case 'payment.captured':
      case 'order.paid':
        if (entity?.order_id && (await Payment.exists({ order_id: entity.order_id }))) await markPaid(entity.order_id, entity.id);
        break;
      case 'payment.failed':
        if (entity?.order_id) {
          await Payment.updateOne(
            { order_id: entity.order_id, status: 'created' },
            { $set: { status: 'failed', failure_reason: entity.error_description || 'Payment failed' } }
          );
        }
        break;
      case 'refund.processed': {
        const refund = event.payload?.refund?.entity;
        if (refund?.payment_id) await finishRefund(refund.payment_id, refund.id);
        break;
      }
      default:
        break; // other events are acknowledged and ignored
    }
  } catch (err) {
    // Let Razorpay retry: forget we saw this event.
    await WebhookEvent.deleteOne({ event_id: eventId });
    throw err;
  }
  return { ok: true };
}

// ---------- refunds ----------

// Marks the payment as refund_pending and queues the refund. Refunds are always
// for the full amount, so a retried job can never refund twice (Razorpay
// refuses a second refund of a fully refunded payment).
export async function startRefund(payment) {
  const updated = await Payment.findOneAndUpdate(
    { _id: payment._id, status: 'paid' },
    { $set: { status: 'refund_pending', refund_amount: payment.amount } },
    { new: true }
  ).lean();
  if (!updated) return;
  await BookingRequest.updateOne({ _id: payment.booking_id }, { $set: { payment_status: 'refund_pending' } });
  await enqueue('refund', { paymentId: String(payment._id) }, { jobId: `refund-${payment._id}` });
}

// Run by the job worker. Throws on a gateway error so the queue retries it.
export async function processRefund(paymentId) {
  const payment = await Payment.findById(paymentId).lean();
  if (!payment || payment.status !== 'refund_pending') return 'nothing to do';
  const refund = await gateway().refund(payment.payment_id, payment.refund_amount);
  await finishRefund(payment.payment_id, refund.id);
  return refund.id;
}

async function finishRefund(paymentId, refundId) {
  const payment = await Payment.findOneAndUpdate(
    { payment_id: paymentId, status: { $in: ['paid', 'refund_pending'] } },
    { $set: { status: 'refunded', refund_id: refundId, refunded_at: new Date() } },
    { new: true }
  ).lean();
  if (!payment) return;
  if (!payment.refund_amount) await Payment.updateOne({ _id: payment._id }, { $set: { refund_amount: payment.amount } });

  const booking = await BookingRequest.findByIdAndUpdate(payment.booking_id, { $set: { payment_status: 'refunded' } }, { new: true }).lean();
  const { invalidateLists } = await import('./bookingService.js');
  if (booking) await invalidateLists(booking.client_id, booking.artist_id);
  await notify(payment.client_id, {
    type: 'payment_refunded',
    title: 'Deposit refunded',
    body: `Your deposit of Rs ${(payment.amount / 100).toLocaleString('en-IN')} has been refunded. It can take 5-7 working days to reach your account.`,
    data: { booking_id: payment.booking_id },
    email: true,
    link: '/my-requests',
  });
}

export async function listForBooking(user, bookingId) {
  const booking = await BookingRequest.findById(bookingId).select('client_id artist_id').lean();
  if (!booking) throw notFound('Booking not found');
  const isParty = [String(booking.client_id), String(booking.artist_id)].includes(user.id);
  if (!isParty && user.role !== 'admin') throw forbidden('Not authorized');
  const payments = await Payment.find({ booking_id: bookingId }).sort({ createdAt: -1 }).lean();
  return payments.map((p) => ({
    id: p._id,
    order_id: p.order_id,
    payment_id: p.payment_id ?? null,
    amount: p.amount / 100,
    status: p.status,
    paid_at: p.paid_at ?? null,
    refund_amount: (p.refund_amount || 0) / 100,
    refunded_at: p.refunded_at ?? null,
  }));
}
