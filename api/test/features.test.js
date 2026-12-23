// Feature tests: calendar + double-booking protection, deposits (Razorpay demo
// gateway, verify + webhook), cancellations and refunds (job queue), reviews,
// chat over REST and Socket.io, notifications, background maintenance, geo
// search and sorting, admin API + audit log, sessions, analytics.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import bcrypt from 'bcryptjs';
import { io as connectSocket } from 'socket.io-client';
import { api, app, auth, register, login, tokenFor, daysFromNow, models, mongoose, setUp, tearDown, waitFor } from './helpers.js';

const { initSocket, closeSocket } = await import('../src/realtime/socket.js');
const { registerChatHandlers } = await import('../src/services/chatService.js');
const { startJobs, stopJobs, enqueue } = await import('../src/jobs/queue.js');
const { runMaintenance } = await import('../src/services/maintenanceService.js');
const { checkoutSignature, webhookSignature } = await import('../src/services/paymentService.js');
const { outbox } = await import('../src/lib/mailer.js');
const { startOfUtcDay, addDays } = await import('../src/lib/dates.js');

const { User, BookingRequest, Payment, Notification, AuditLog } = models;
const ctx = {};
let server;
let baseUrl;
const sockets = [];

before(async () => {
  await setUp();
  server = http.createServer(app);
  await initSocket(server, registerChatHandlers);
  ctx.jobsMode = startJobs();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  for (const s of sockets) s.disconnect();
  await closeSocket();
  await new Promise((resolve) => server.close(resolve));
  await stopJobs();
  await tearDown();
});

// ---------------------------------------------------------------- helpers

const book = (token, artistId, date, extra = {}) =>
  api()
    .post('/api/bookings')
    .set(auth(token))
    .send({ artist_id: artistId, event_type: 'wedding', event_date: date, event_location: 'Mumbai, Taj', message: 'Please perform', ...extra });
const setStatus = (token, id, body) => api().patch(`/api/bookings/${id}/status`).set(auth(token)).send(body);
const cancel = (token, id, body = {}) => api().post(`/api/bookings/${id}/cancel`).set(auth(token)).send(body);
const notificationsOf = (userId, type) => Notification.countDocuments({ user_id: userId, type });

async function payDeposit(token, bookingId, paymentId) {
  const order = await api().post(`/api/bookings/${bookingId}/payments/order`).set(auth(token));
  assert.equal(order.status, 201, order.text);
  const { order_id } = order.body.order;
  const verify = await api()
    .post(`/api/bookings/${bookingId}/payments/verify`)
    .set(auth(token))
    .send({ razorpay_order_id: order_id, razorpay_payment_id: paymentId, razorpay_signature: checkoutSignature(order_id, paymentId) });
  assert.equal(verify.status, 200, verify.text);
  return order_id;
}

// A booking already in the past, accepted, so it can be completed and reviewed.
async function pastAcceptedBooking(clientId, artistId, daysAgo) {
  return BookingRequest.create({
    client_id: clientId,
    artist_id: artistId,
    event_type: 'concert',
    event_date: addDays(startOfUtcDay(), -daysAgo),
    event_location: 'Pune',
    message: 'Concert',
    status: 'accepted',
    holds_date: true,
  });
}

function connect(token) {
  const socket = connectSocket(baseUrl, { auth: { token }, transports: ['websocket'], reconnection: false, forceNew: true });
  sockets.push(socket);
  return socket;
}
const connected = (socket) =>
  new Promise((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });
function nextEvent(socket, event, predicate = () => true, timeout = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no "${event}" event within ${timeout}ms`)), timeout);
    const handler = (payload) => {
      if (!predicate(payload)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(payload);
    };
    socket.on(event, handler);
  });
}

// ---------------------------------------------------------------- setup

test('setup: two clients, two artists and an admin', async () => {
  const a = await register({ role: 'client', email: 'ca@test.com', password: 'password123', name: 'Anita Client', phone: '+91 90000 00001' });
  const b = await register({ role: 'client', email: 'cb@test.com', password: 'password123', name: 'Bilal Client' });
  const x = await register({ role: 'artist', email: 'ax@test.com', password: 'password123', name: 'Xena Vocalist', category: 'Singer', city: 'Mumbai' });
  const y = await register({ role: 'artist', email: 'ay@test.com', password: 'password123', name: 'Yash Guitarist', category: 'Guitarist', city: 'Delhi' });
  for (const r of [a, b, x, y]) assert.equal(r.status, 201, r.text);
  Object.assign(ctx, { A: a.body.user.id, B: b.body.user.id, X: x.body.user.id, Y: y.body.user.id });

  await User.create({ role: 'admin', email: 'admin@test.com', name: 'Admin', password_hash: await bcrypt.hash('admin-password-123', 10) });
  ctx.tA = await tokenFor('ca@test.com');
  ctx.tB = await tokenFor('cb@test.com');
  ctx.tX = await tokenFor('ax@test.com');
  ctx.tY = await tokenFor('ay@test.com');
  ctx.tAdmin = await tokenFor('admin@test.com', 'admin-password-123');

  const ux = await api()
    .post('/api/artist/update')
    .set(auth(ctx.tX))
    .send({ deposit_percent: 20, latitude: 19.076, longitude: 72.8777, budget_min: 5000, budget_max: 20000 });
  assert.equal(ux.status, 200, ux.text);
  const uy = await api().post('/api/artist/update').set(auth(ctx.tY)).send({ latitude: 28.6139, longitude: 77.209 });
  assert.equal(uy.status, 200, uy.text);
  assert.equal((await api().post('/api/artist/update').set(auth(ctx.tY)).send({ latitude: 10 })).status, 400, 'latitude alone');
});

// ---------------------------------------------------------------- calendar

test('calendar: artists block and unblock days; clients cannot book a blocked day', async () => {
  const d1 = daysFromNow(20);
  const d2 = daysFromNow(21);
  const block = await api().post('/api/artist/blocks').set(auth(ctx.tX)).send({ dates: [d1, d2, d1], reason: 'Family wedding' });
  assert.equal(block.status, 201, block.text);
  assert.deepEqual(block.body.blocked, [d1, d2]);
  assert.equal((await api().post('/api/artist/blocks').set(auth(ctx.tX)).send({ dates: [d1] })).status, 201, 'blocking again is harmless');
  assert.equal((await api().post('/api/artist/blocks').set(auth(ctx.tX)).send({ dates: ['2020-01-01'] })).status, 400);
  assert.equal((await api().post('/api/artist/blocks').set(auth(ctx.tX)).send({ dates: [] })).status, 400);
  assert.equal((await api().post('/api/artist/blocks').set(auth(ctx.tA)).send({ dates: [d1] })).status, 403);

  const own = await api().get('/api/artist/blocks').set(auth(ctx.tX));
  assert.deepEqual(own.body.blocks, [
    { date: d1, reason: 'Family wedding' },
    { date: d2, reason: 'Family wedding' },
  ]);

  const pub = await api().get(`/api/artists/${ctx.X}/calendar`);
  assert.equal(pub.status, 200);
  assert.deepEqual(pub.body.unavailable.slice(0, 2), [
    { date: d1, reason: 'blocked' },
    { date: d2, reason: 'blocked' },
  ]);
  assert.ok(!JSON.stringify(pub.body).includes('Family wedding'), 'private notes are not public');

  const blocked = await book(ctx.tA, ctx.X, d1);
  assert.equal(blocked.status, 409);
  assert.match(blocked.body.error, /not available/);

  assert.equal((await api().delete(`/api/artist/blocks/${d2}`).set(auth(ctx.tX))).status, 200);
  assert.equal((await api().delete(`/api/artist/blocks/${d2}`).set(auth(ctx.tX))).status, 404);
  assert.equal((await api().delete('/api/artist/blocks/tomorrow').set(auth(ctx.tX))).status, 400);
  assert.equal((await book(ctx.tA, ctx.X, d2)).status, 201, 'unblocked day can be booked');
});

// ---------------------------------------------------------------- double booking

test('accepting a booking takes the day: other requests are declined and the day shows as booked', async () => {
  const D = daysFromNow(30);
  const a = await book(ctx.tA, ctx.X, D, { budget: 10000 });
  const b = await book(ctx.tB, ctx.X, D, { budget: 8000 });
  assert.equal(a.status, 201, a.text);
  assert.equal(b.status, 201, b.text);

  const accepted = await setStatus(ctx.tX, a.body.booking._id, { status: 'accepted' });
  assert.equal(accepted.status, 200, accepted.text);
  assert.equal(accepted.body.booking.deposit_amount, 2000, '20% of the 10,000 budget');
  assert.equal(accepted.body.booking.payment_status, 'due');
  ctx.depositBooking = a.body.booking._id;
  ctx.D = D;

  const other = await BookingRequest.findById(b.body.booking._id).lean();
  assert.equal(other.status, 'rejected');
  assert.equal(other.auto_declined, true);
  assert.equal(await notificationsOf(ctx.B, 'booking_rejected'), 1);

  const late = await book(ctx.tB, ctx.X, D);
  assert.equal(late.status, 409);
  assert.match(late.body.error, /already booked/);

  const blockBooked = await api().post('/api/artist/blocks').set(auth(ctx.tX)).send({ dates: [D] });
  assert.equal(blockBooked.status, 409);

  const cal = await api().get(`/api/artists/${ctx.X}/calendar`);
  assert.ok(cal.body.unavailable.some((u) => u.date === D && u.reason === 'booked'));
});

test('two accepts for the same day at the same moment: the database lets only one through', async () => {
  const E = daysFromNow(31);
  const p1 = await book(ctx.tA, ctx.X, E);
  const p2 = await book(ctx.tB, ctx.X, E);
  const results = await Promise.all([
    setStatus(ctx.tX, p1.body.booking._id, { status: 'accepted' }),
    setStatus(ctx.tX, p2.body.booking._id, { status: 'accepted' }),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  assert.equal(await BookingRequest.countDocuments({ artist_id: ctx.X, event_date: new Date(E), holds_date: true }), 1);
});

test('deposit rules when accepting', async () => {
  const F = daysFromNow(33);
  const r = await book(ctx.tA, ctx.Y, F, { budget: 5000 });
  const id = r.body.booking._id;
  assert.equal((await setStatus(ctx.tY, id, { status: 'accepted', deposit_amount: 6000 })).status, 400, 'more than the budget');
  assert.equal((await setStatus(ctx.tY, id, { status: 'accepted', deposit_amount: 0.5 })).status, 400, 'below Rs 1');
  assert.equal((await setStatus(ctx.tY, id, { status: 'rejected', deposit_amount: 100 })).status, 400, 'only when accepting');

  const ok = await setStatus(ctx.tY, id, { status: 'accepted', deposit_amount: 0 });
  assert.equal(ok.status, 200, ok.text);
  assert.equal(ok.body.booking.payment_status, 'none');
  const order = await api().post(`/api/bookings/${id}/payments/order`).set(auth(ctx.tA));
  assert.equal(order.status, 409);
  assert.match(order.body.error, /No deposit is due/);
});

// ---------------------------------------------------------------- payments

test('deposit payment: order, signature check, idempotent verify', async () => {
  const id = ctx.depositBooking;
  assert.equal((await api().post(`/api/bookings/${id}/payments/order`).set(auth(ctx.tB))).status, 403, 'not their booking');

  const o1 = await api().post(`/api/bookings/${id}/payments/order`).set(auth(ctx.tA));
  assert.equal(o1.status, 201, o1.text);
  assert.equal(o1.body.order.provider, 'demo');
  assert.equal(o1.body.order.amount, 200000, 'Rs 2,000 in paise');
  const o2 = await api().post(`/api/bookings/${id}/payments/order`).set(auth(ctx.tA));
  assert.equal(o2.body.order.order_id, o1.body.order.order_id, 'reopening checkout reuses the order');

  const { order_id } = o1.body.order;
  const forged = await api()
    .post(`/api/bookings/${id}/payments/verify`)
    .set(auth(ctx.tA))
    .send({ razorpay_order_id: order_id, razorpay_payment_id: 'pay_demo_1', razorpay_signature: 'f'.repeat(64) });
  assert.equal(forged.status, 400);

  const body = { razorpay_order_id: order_id, razorpay_payment_id: 'pay_demo_1', razorpay_signature: checkoutSignature(order_id, 'pay_demo_1') };
  const v1 = await api().post(`/api/bookings/${id}/payments/verify`).set(auth(ctx.tA)).send(body);
  assert.equal(v1.status, 200, v1.text);
  assert.equal(v1.body.payment.status, 'paid');
  const v2 = await api().post(`/api/bookings/${id}/payments/verify`).set(auth(ctx.tA)).send(body);
  assert.equal(v2.status, 200, 'verifying twice is harmless');

  assert.equal((await BookingRequest.findById(id).lean()).payment_status, 'paid');
  assert.equal(await notificationsOf(ctx.X, 'payment_received'), 1, 'artist notified once');

  const list = await api().get(`/api/bookings/${id}/payments`).set(auth(ctx.tX));
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.payments.map((p) => [p.amount, p.status]), [[2000, 'paid']]);
  assert.equal((await api().get(`/api/bookings/${id}/payments`).set(auth(ctx.tB))).status, 403);
  assert.equal((await api().post(`/api/bookings/${id}/payments/order`).set(auth(ctx.tA))).status, 409, 'already paid');
});

test('Razorpay webhook: signature checked, booking paid even if the browser never called verify, repeats ignored', async () => {
  const G = daysFromNow(40);
  const r = await book(ctx.tA, ctx.X, G, { budget: 5000 });
  ctx.webhookBooking = r.body.booking._id;
  await setStatus(ctx.tX, ctx.webhookBooking, { status: 'accepted', deposit_amount: 1000 });
  const order = await api().post(`/api/bookings/${ctx.webhookBooking}/payments/order`).set(auth(ctx.tA));
  const payload = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_demo_wh', order_id: order.body.order.order_id } } } });

  const send = (signature, eventId = 'evt_1') =>
    api()
      .post('/api/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Signature', signature)
      .set('X-Razorpay-Event-Id', eventId)
      .send(payload);

  assert.equal((await send('0'.repeat(64))).status, 400, 'bad signature');
  const ok = await send(webhookSignature(payload));
  assert.equal(ok.status, 200, ok.text);
  assert.equal((await BookingRequest.findById(ctx.webhookBooking).lean()).payment_status, 'paid');
  assert.equal((await Payment.findOne({ order_id: order.body.order.order_id }).lean()).payment_id, 'pay_demo_wh');

  const again = await send(webhookSignature(payload));
  assert.equal(again.body.duplicate, true);
});

// ---------------------------------------------------------------- cancellations + refunds

test('client cancels early: full refund through the job queue; the day becomes free', async () => {
  const res = await cancel(ctx.tA, ctx.depositBooking, { reason: 'Event postponed' });
  assert.equal(res.status, 200, res.text);
  assert.deepEqual(res.body.refund, { amount: 2000, status: 'refund_pending' });

  await waitFor(async () => (await Payment.findOne({ booking_id: ctx.depositBooking }).lean()).status === 'refunded', { what: 'refund' });
  const booking = await BookingRequest.findById(ctx.depositBooking).lean();
  assert.equal(booking.payment_status, 'refunded');
  assert.equal(booking.cancelled_by, 'client');
  assert.equal(await notificationsOf(ctx.X, 'booking_cancelled'), 1);
  await waitFor(() => outbox.some((m) => m.to === 'ca@test.com' && m.subject === 'Deposit refunded'), { what: 'refund email' });

  // The day is free again.
  const again = await book(ctx.tB, ctx.X, ctx.D);
  assert.equal(again.status, 201, again.text);
  assert.equal((await setStatus(ctx.tX, again.body.booking._id, { status: 'accepted' })).status, 200);
});

test('client cancels late: the deposit is kept', async () => {
  const r = await book(ctx.tA, ctx.X, daysFromNow(3), { budget: 5000 });
  const id = r.body.booking._id;
  await setStatus(ctx.tX, id, { status: 'accepted', deposit_amount: 500 });
  await payDeposit(ctx.tA, id, 'pay_demo_late');
  const res = await cancel(ctx.tA, id);
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.refund.status, 'kept');
  assert.equal((await Payment.findOne({ booking_id: id }).lean()).status, 'paid');
});

test('artist cancels: the client always gets the full deposit back', async () => {
  assert.equal((await cancel(ctx.tY, ctx.webhookBooking)).status, 403, 'another artist');
  const res = await cancel(ctx.tX, ctx.webhookBooking, { reason: 'Unwell' });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.refund.amount, 1000);
  await waitFor(async () => (await Payment.findOne({ booking_id: ctx.webhookBooking }).lean()).status === 'refunded', { what: 'refund' });
  assert.equal((await cancel(ctx.tX, ctx.webhookBooking)).status, 409, 'already cancelled');
});

// ---------------------------------------------------------------- reviews

test('reviews: only after completion, once, by the client; rating kept up to date', async () => {
  const first = await pastAcceptedBooking(ctx.A, ctx.X, 3);
  const second = await pastAcceptedBooking(ctx.B, ctx.X, 5);
  const review = (token, id, body) => api().post(`/api/bookings/${id}/review`).set(auth(token)).send(body);

  assert.equal((await review(ctx.tA, first._id, { rating: 5 })).status, 409, 'not completed yet');
  assert.equal((await setStatus(ctx.tX, first._id, { status: 'completed' })).status, 200);
  assert.equal((await setStatus(ctx.tX, second._id, { status: 'completed' })).status, 200);

  assert.equal((await review(ctx.tB, first._id, { rating: 5 })).status, 403, 'not their booking');
  assert.equal((await review(ctx.tA, first._id, { rating: 6 })).status, 400);
  assert.equal((await review(ctx.tA, first._id, { rating: 'abc' })).status, 400);

  const r1 = await review(ctx.tA, first._id, { rating: 5, comment: 'Amazing voice' });
  assert.equal(r1.status, 201, r1.text);
  assert.equal((await review(ctx.tA, first._id, { rating: 4 })).status, 409, 'once per booking');
  assert.equal((await api().get(`/api/artists/${ctx.X}`)).body.artist.rating, 5);

  const r2 = await review(ctx.tB, second._id, { rating: 3, comment: 'Started late' });
  assert.equal(r2.status, 201);
  ctx.reviewB = r2.body.review.id;

  const profile = (await api().get(`/api/artists/${ctx.X}`)).body.artist;
  assert.equal(profile.rating, 4);
  assert.equal(profile.reviews, 2);

  const list = await api().get(`/api/artists/${ctx.X}/reviews`);
  assert.equal(list.body.average, 4);
  assert.equal(list.body.count, 2);
  assert.deepEqual(list.body.breakdown, { 1: 0, 2: 0, 3: 1, 4: 0, 5: 1 });
  assert.ok(!JSON.stringify(list.body).includes('@test.com'), 'no client emails in public reviews');

  const reply = await api().post(`/api/artist/reviews/${ctx.reviewB}/reply`).set(auth(ctx.tX)).send({ reply: 'Sorry, traffic!' });
  assert.equal(reply.status, 200, reply.text);
  assert.equal(reply.body.review.artist_reply, 'Sorry, traffic!');
  assert.equal((await api().post(`/api/artist/reviews/${ctx.reviewB}/reply`).set(auth(ctx.tY)).send({ reply: 'x' })).status, 403);
  assert.equal(await notificationsOf(ctx.X, 'new_review'), 2);
});

// ---------------------------------------------------------------- chat + sockets

test('sockets refuse connections without a valid token', async () => {
  await assert.rejects(connected(connect('not-a-token')), /Invalid or expired token/);
  await assert.rejects(connected(connect(undefined)), /Missing token/);
});

test('chat: messages arrive live over Socket.io, only the two people in the booking can use it', async () => {
  const r = await book(ctx.tA, ctx.X, daysFromNow(60));
  const id = r.body.booking._id;
  ctx.chatBooking = id;
  const sockA = connect(ctx.tA);
  const sockX = connect(ctx.tX);
  const sockB = connect(ctx.tB);
  await Promise.all([connected(sockA), connected(sockX), connected(sockB)]);

  // Client writes over REST; the artist's socket receives it, plus one notification.
  const gotMessage = nextEvent(sockX, 'chat:message', (m) => m.booking_id === id);
  const gotNotice = nextEvent(sockX, 'notification', (n) => n.type === 'new_message');
  const sent = await api().post(`/api/bookings/${id}/messages`).set(auth(ctx.tA)).send({ body: 'Can you also sing ghazals?' });
  assert.equal(sent.status, 201, sent.text);
  assert.equal((await gotMessage).body, 'Can you also sing ghazals?');
  await gotNotice;

  // Artist replies over the socket; the client's socket receives it.
  const reachesClient = nextEvent(sockA, 'chat:message', (m) => m.body === 'Yes, happily');
  const ack = await sockX.emitWithAck('chat:send', { booking_id: id, body: 'Yes, happily' });
  assert.equal(ack.ok, true, JSON.stringify(ack));
  await reachesClient;

  await api().post(`/api/bookings/${id}/messages`).set(auth(ctx.tA)).send({ body: 'Great, thanks!' });
  assert.equal(
    await Notification.countDocuments({ user_id: ctx.X, type: 'new_message', read_at: null }),
    1,
    'one unread "new message" notification per chat, not one per message'
  );

  // Someone outside the booking.
  assert.equal((await api().get(`/api/bookings/${id}/messages`).set(auth(ctx.tB))).status, 403);
  const outsider = await sockB.emitWithAck('chat:send', { booking_id: id, body: 'hello?' });
  assert.equal(outsider.ok, false);
  const invalid = await sockA.emitWithAck('chat:send', { booking_id: 'x', body: '' });
  assert.equal(invalid.ok, false);

  // History, unread counts, read receipts, typing.
  const history = await api().get(`/api/bookings/${id}/messages`).set(auth(ctx.tX));
  assert.deepEqual(history.body.items.map((m) => m.body), ['Can you also sing ghazals?', 'Yes, happily', 'Great, thanks!']);
  const unread = await api().get('/api/bookings/unread-messages').set(auth(ctx.tX));
  assert.deepEqual(unread.body.chats.map((c) => [String(c.booking_id), c.unread]), [[id, 2]]);

  const readReceipt = nextEvent(sockA, 'chat:read', (e) => e.booking_id === id);
  const read = await api().post(`/api/bookings/${id}/messages/read`).set(auth(ctx.tX));
  assert.equal(read.body.marked, 2);
  await readReceipt;

  const typing = nextEvent(sockA, 'chat:typing', (e) => e.booking_id === id);
  sockX.emit('chat:typing', { booking_id: id });
  assert.equal((await typing).user_id, ctx.X);

  // Closed booking: history stays, sending is refused.
  await cancel(ctx.tA, id);
  const closed = await api().post(`/api/bookings/${id}/messages`).set(auth(ctx.tA)).send({ body: 'one more thing' });
  assert.equal(closed.status, 409);
  assert.match(closed.body.error, /read-only/);
});

test('notifications: list, unread count, mark read', async () => {
  const list = await api().get('/api/notifications').set(auth(ctx.tX));
  assert.equal(list.status, 200);
  assert.ok(list.body.total > 3);
  assert.ok(list.body.unread > 0);

  const first = list.body.items[0];
  const one = await api().post(`/api/notifications/${first.id}/read`).set(auth(ctx.tX));
  assert.equal(one.body.notification.read, true);
  assert.equal((await api().post(`/api/notifications/${first.id}/read`).set(auth(ctx.tA))).status, 404, "someone else's");

  await api().post('/api/notifications/read-all').set(auth(ctx.tX));
  const after = await api().get('/api/notifications?unread=true').set(auth(ctx.tX));
  assert.equal(after.body.unread, 0);
  assert.equal(after.body.items.length, 0);
});

// ---------------------------------------------------------------- background jobs

test('maintenance job: expires unanswered requests and sends next-day reminders once', async () => {
  const now = new Date();
  const oid = (id) => new mongoose.Types.ObjectId(id);
  // Inserted directly so createdAt can be set in the past.
  const base = { artist_id: oid(ctx.Y), event_type: 'birthday', event_location: 'Delhi', message: 'x', status: 'pending', is_active: true };
  const { insertedId: stale } = await BookingRequest.collection.insertOne({
    ...base,
    client_id: oid(ctx.A),
    event_date: new Date(daysFromNow(90)),
    createdAt: addDays(now, -20),
    updatedAt: addDays(now, -20),
  });
  const { insertedId: passed } = await BookingRequest.collection.insertOne({
    ...base,
    client_id: oid(ctx.B),
    event_date: new Date(daysFromNow(-1)),
    createdAt: now,
    updatedAt: now,
  });
  const tomorrow = await BookingRequest.create({
    client_id: ctx.A,
    artist_id: ctx.Y,
    event_type: 'private',
    event_date: new Date(daysFromNow(1)),
    event_location: 'Delhi',
    message: 'x',
    status: 'accepted',
    holds_date: true,
  });

  const mode = await enqueue('maintenance');
  assert.equal(mode, ctx.jobsMode === 'redis' ? 'queued' : 'inline');
  await waitFor(
    async () => {
      const [s, p, t] = await Promise.all([BookingRequest.findById(stale).lean(), BookingRequest.findById(passed).lean(), BookingRequest.findById(tomorrow._id).lean()]);
      return s.status === 'expired' && p.status === 'expired' && t.reminder_sent_at;
    },
    { what: 'maintenance job' }
  );
  assert.equal(await notificationsOf(ctx.B, 'booking_expired'), 1);
  assert.equal(await notificationsOf(ctx.Y, 'booking_reminder'), 1);
  await waitFor(() => outbox.some((m) => m.to === 'ca@test.com' && m.subject === 'Your booking request expired'), { what: 'expiry email' });

  // Running it again changes nothing: no second reminder.
  assert.deepEqual(await runMaintenance(), { expired: 0, reminded: 0 });
  assert.equal(await notificationsOf(ctx.Y, 'booking_reminder'), 1);

  const health = await api().get('/api/health');
  assert.equal(health.body.jobs, ctx.jobsMode);
  assert.equal(health.body.payments, 'demo');
});

// ---------------------------------------------------------------- search

test('search: artists near a point, sorted by distance, rating or price', async () => {
  const near = await api().get('/api/artists?lat=19.07&lng=72.88&radiusKm=50');
  assert.equal(near.status, 200, near.text);
  assert.deepEqual(near.body.items.map((a) => a.id), [ctx.X]);
  assert.ok(near.body.items[0].distance_km < 5);
  assert.equal(near.body.sort, 'distance');

  const wide = await api().get('/api/artists?lat=19.07&lng=72.88&radiusKm=2000');
  assert.equal(wide.status, 200, wide.text);
  assert.deepEqual(wide.body.items.map((a) => a.id), [ctx.X, ctx.Y], 'nearest first');
  assert.ok(wide.body.items[1].distance_km > 1000);

  assert.equal((await api().get('/api/artists?sort=distance')).status, 400, 'distance needs a point');
  assert.equal((await api().get('/api/artists?lat=19')).status, 400, 'lat without lng');
  assert.equal((await api().get('/api/artists?lat=200&lng=10')).status, 400);

  const byRating = await api().get('/api/artists?sort=rating');
  assert.equal(byRating.status, 200, byRating.text);
  assert.equal(byRating.body.items[0].id, ctx.X);
  const byPrice = await api().get('/api/artists?sort=price_low');
  assert.equal(byPrice.status, 200, byPrice.text);
  assert.deepEqual(byPrice.body.items.map((a) => a.id), [ctx.X, ctx.Y], 'artists without a price come last');
});

// ---------------------------------------------------------------- admin

test('admin API is for admins only, and admin accounts cannot be created by signing up', async () => {
  assert.equal((await api().get('/api/admin/stats').set(auth(ctx.tX))).status, 403);
  assert.equal((await api().get('/api/admin/stats')).status, 401);
  assert.equal((await register({ role: 'admin', email: 'sneaky@test.com', password: 'password123' })).status, 400);

  const stats = await api().get('/api/admin/stats').set(auth(ctx.tAdmin));
  assert.equal(stats.status, 200, stats.text);
  assert.equal(stats.body.stats.users.by_role.client, 2);
  assert.equal(stats.body.stats.payments.deposits_collected, 3500);
  assert.equal(stats.body.stats.payments.refunded, 3000);

  const artists = await api().get('/api/admin/users?role=artist').set(auth(ctx.tAdmin));
  assert.equal(artists.body.total, 2);
  const search = await api().get('/api/admin/users?q=xena').set(auth(ctx.tAdmin));
  assert.deepEqual(search.body.items.map((u) => u.email), ['ax@test.com']);
});

test('admin verifies an artist: badge in search, artist notified, action audit-logged', async () => {
  const res = await api().patch(`/api/admin/artists/${ctx.X}/verify`).set(auth(ctx.tAdmin)).send({ verified: true });
  assert.equal(res.status, 200, res.text);
  const verified = await api().get('/api/artists?verified=true');
  assert.deepEqual(verified.body.items.map((a) => a.id), [ctx.X]);
  assert.equal(verified.body.items[0].verified, true);
  assert.equal(await notificationsOf(ctx.X, 'artist_verified'), 1);
  assert.ok(await AuditLog.exists({ action: 'artist.verify', target_id: ctx.X }));
});

test('admin bans a user: their sessions end at once and they cannot log in; unban restores login', async () => {
  assert.equal((await api().patch(`/api/admin/users/${ctx.B}/status`).set(auth(ctx.tAdmin)).send({ status: 'banned' })).status, 400, 'reason required');
  const self = await User.findOne({ email: 'admin@test.com' }).lean();
  assert.equal((await api().patch(`/api/admin/users/${self._id}/status`).set(auth(ctx.tAdmin)).send({ status: 'banned', reason: 'x' })).status, 400);

  const ban = await api().patch(`/api/admin/users/${ctx.B}/status`).set(auth(ctx.tAdmin)).send({ status: 'banned', reason: 'Fake bookings' });
  assert.equal(ban.status, 200, ban.text);
  const oldToken = await api().get('/api/me').set(auth(ctx.tB));
  assert.equal(oldToken.status, 403);
  assert.equal(oldToken.body.error, 'This account has been suspended');
  assert.equal((await login('cb@test.com', 'password123')).status, 403);
  await assert.rejects(connected(connect(ctx.tB)), /suspended/);

  assert.equal((await api().patch(`/api/admin/users/${ctx.B}/status`).set(auth(ctx.tAdmin)).send({ status: 'active' })).status, 200);
  assert.equal((await api().get('/api/me').set(auth(ctx.tB))).status, 401, 'tokens from before the ban stay dead');
  ctx.tB = await tokenFor('cb@test.com');
  assert.equal((await api().get('/api/me').set(auth(ctx.tB))).status, 200);
});

test('a banned artist disappears from search, profile and booking', async () => {
  await api().patch(`/api/admin/users/${ctx.Y}/status`).set(auth(ctx.tAdmin)).send({ status: 'banned', reason: 'No-shows' });
  const list = await api().get('/api/artists');
  assert.ok(!list.body.items.some((a) => a.id === ctx.Y));
  assert.equal((await api().get(`/api/artists/${ctx.Y}`)).status, 404);
  assert.equal((await book(ctx.tA, ctx.Y, daysFromNow(70))).status, 404);
  await api().patch(`/api/admin/users/${ctx.Y}/status`).set(auth(ctx.tAdmin)).send({ status: 'active' });
  assert.equal((await api().get(`/api/artists/${ctx.Y}`)).status, 200);
});

test('admin hides an abusive review: the rating is recalculated', async () => {
  const hide = await api().patch(`/api/admin/reviews/${ctx.reviewB}`).set(auth(ctx.tAdmin)).send({ hidden: true });
  assert.equal(hide.status, 200, hide.text);
  let artist = (await api().get(`/api/artists/${ctx.X}`)).body.artist;
  assert.deepEqual([artist.rating, artist.reviews], [5, 1]);
  assert.equal((await api().get(`/api/artists/${ctx.X}/reviews`)).body.items.length, 1);

  await api().patch(`/api/admin/reviews/${ctx.reviewB}`).set(auth(ctx.tAdmin)).send({ hidden: 'false' });
  artist = (await api().get(`/api/artists/${ctx.X}`)).body.artist;
  assert.deepEqual([artist.rating, artist.reviews], [4, 2]);
});

test('audit log and bookings overview', async () => {
  const log = await api().get('/api/admin/audit-log').set(auth(ctx.tAdmin));
  assert.equal(log.status, 200);
  const actions = log.body.items.map((e) => e.action);
  for (const a of ['artist.verify', 'user.ban', 'user.unban', 'review.hide', 'review.show']) assert.ok(actions.includes(a), a);
  assert.equal(log.body.items[0].actor_id.email, 'admin@test.com');

  const forB = await api().get(`/api/admin/audit-log?target_id=${ctx.B}`).set(auth(ctx.tAdmin));
  assert.deepEqual(forB.body.items.map((e) => e.action), ['user.unban', 'user.ban']);

  const cancelled = await api().get('/api/admin/bookings?status=cancelled').set(auth(ctx.tAdmin));
  assert.ok(cancelled.body.total >= 3);
  assert.ok(cancelled.body.items.every((b) => b.status === 'cancelled'));
});

// ---------------------------------------------------------------- analytics + sessions

test('artist analytics: requests by month, acceptance rate, response time, earnings, deposits', async () => {
  assert.equal((await api().get('/api/artist/analytics').set(auth(ctx.tA))).status, 403);
  const res = await api().get('/api/artist/analytics?months=100').set(auth(ctx.tX));
  assert.equal(res.status, 200, res.text);
  const a = res.body.analytics;
  assert.equal(a.period.months, 24, 'months is capped');
  assert.equal(a.by_month.length, 24);
  assert.equal(a.by_month.at(-1).month, new Date().toISOString().slice(0, 7));
  assert.ok(a.totals.requests >= 10);
  assert.ok(a.totals.acceptance_rate > 0 && a.totals.acceptance_rate <= 100);
  assert.equal(a.totals.deposits_received, 3500, 'three deposits were paid');
  assert.equal(a.totals.deposits_refunded, 3000, 'two of them were refunded');
  assert.equal(a.reviews.count, 2);
  assert.ok(a.by_event_type.some((e) => e.event_type === 'wedding'));
});

test('log out everywhere: old tokens stop working, a new login works', async () => {
  const res = await api().post('/api/logout-all').set(auth(ctx.tA));
  assert.equal(res.status, 200);
  const old = await api().get('/api/me').set(auth(ctx.tA));
  assert.equal(old.status, 401);
  assert.equal(old.body.error, 'Session ended, please log in again');
  const fresh = await tokenFor('ca@test.com');
  assert.equal((await api().get('/api/me').set(auth(fresh))).status, 200);
});
