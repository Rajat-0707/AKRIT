// Core API tests: auth, security, artist profile, search, bookings.
// Real Express app, real MongoDB, real Redis (see helpers.js for the setup and
// how to run the same tests with Redis down).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import jwt from 'jsonwebtoken';
import {
  api, auth, register, login, tokenFor, daysFromNow, trackImage, imageFiles,
  PNG, HTML, IMAGES_DIR, models, setUp, tearDown,
} from './helpers.js';

const { User, ArtistProfile, BookingRequest } = models;
const ctx = {};

before(setUp);
after(tearDown);

// ---------------------------------------------------------------- basics

test('health reports database and redis state', async () => {
  const res = await api().get('/api/health');
  assert.equal(res.status, 200);
  assert.equal(res.body.db, true);
  assert.equal(typeof res.body.redis, 'boolean');
});

test('unknown routes and broken JSON return JSON errors', async () => {
  const notFound = await api().get('/api/nope');
  assert.equal(notFound.status, 404);
  assert.equal(notFound.body.success, false);

  const badJson = await api().post('/api/login').set('Content-Type', 'application/json').send('{"email": ');
  assert.equal(badJson.status, 400);
  assert.equal(badJson.body.error, 'Request body is not valid JSON');
});

test('security headers are set and CORS only allows listed origins', async () => {
  const res = await api().get('/api/health').set('Origin', 'https://evil.example');
  assert.equal(res.headers['x-content-type-options'], 'nosniff');
  assert.equal(res.headers['x-powered-by'], undefined);
  assert.equal(res.headers['access-control-allow-origin'], undefined);

  const ok = await api().get('/api/health').set('Origin', 'http://localhost:5173');
  assert.equal(ok.headers['access-control-allow-origin'], 'http://localhost:5173');
});

// ---------------------------------------------------------------- register

test('register validates input before doing anything', async () => {
  assert.equal((await register({ role: 'client', email: 'bad', password: 'password123' })).status, 400);
  assert.equal((await register({ role: 'client', email: 'a@b.co', password: 'short' })).status, 400);
  assert.equal((await register({ role: 'admin', email: 'a@b.co', password: 'password123' })).status, 400);
});

test('client and artist can register; duplicate email is 409 (case-insensitive)', async () => {
  const client = await register({ role: 'client', email: 'Client1@Test.com', password: 'password123', name: 'Client One', phone: '+91 98765 43210', city: 'Delhi', business_type: '' });
  assert.equal(client.status, 201, client.text);
  assert.equal(client.body.user.email, 'client1@test.com');

  const dup = await register({ role: 'client', email: 'client1@test.com', password: 'password123' });
  assert.equal(dup.status, 409);

  const client2 = await register({ role: 'client', email: 'client2@test.com', password: 'password123', name: 'Client Two' });
  assert.equal(client2.status, 201);

  // Artist without a photo still gets a profile row.
  const artist = await register({ role: 'artist', email: 'artist1@test.com', password: 'password123', name: 'Asha Singer', category: 'Singer', city: 'Mumbai' });
  assert.equal(artist.status, 201);
  assert.ok(await ArtistProfile.exists({ user_id: artist.body.user.id }));

  ctx.clientId = client.body.user.id;
  ctx.client2Id = client2.body.user.id;
  ctx.artistId = artist.body.user.id;
});

test('two signups with the same email at the same moment: one wins, the other gets 409', async () => {
  const body = { role: 'client', email: 'race@test.com', password: 'password123' };
  const results = await Promise.all([register(body), register(body)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
});

test('artist photo upload: real image saved, served safely, and URL uses PUBLIC_URL', async () => {
  const res = await api()
    .post('/api/register')
    .field('role', 'artist')
    .field('email', 'artist2@test.com')
    .field('password', 'password123')
    .field('name', 'Ravi Drummer')
    .field('category', 'Drummer')
    .field('city', 'Pune')
    .attach('photo', PNG, { filename: 'me.png', contentType: 'image/png' });
  assert.equal(res.status, 201, res.text);
  trackImage(res.body.img);
  assert.match(res.body.img, /^http:\/\/api\.test\.local\/uploads\/images\/artist-[0-9a-f-]+\.png$/);
  ctx.artist2Id = res.body.user.id;

  const stored = await ArtistProfile.findOne({ user_id: ctx.artist2Id }).lean();
  assert.match(stored.img_url, /^\/uploads\/images\//, 'database stores a path, not a localhost URL');

  const served = await api().get(new URL(res.body.img).pathname);
  assert.equal(served.status, 200);
  assert.equal(served.headers['x-content-type-options'], 'nosniff');
  assert.match(served.headers['content-security-policy'], /default-src 'none'/);
});

test('an HTML file disguised as a PNG is rejected and nothing is written to disk', async () => {
  const before = imageFiles().length;
  const res = await api()
    .post('/api/register')
    .field('role', 'artist')
    .field('email', 'evil@test.com')
    .field('password', 'password123')
    .attach('photo', HTML, { filename: 'evil.html', contentType: 'image/png' });
  assert.equal(res.status, 400);
  assert.equal(imageFiles().length, before);
  assert.equal(await User.exists({ email: 'evil@test.com' }), null);

  // A failed signup (bad email) with a valid photo also leaves no file behind.
  const res2 = await api()
    .post('/api/register')
    .field('role', 'artist')
    .field('email', 'not-an-email')
    .field('password', 'password123')
    .attach('photo', PNG, { filename: 'me.png', contentType: 'image/png' });
  assert.equal(res2.status, 400);
  assert.equal(imageFiles().length, before);
});

test('/uploads only serves image files', async () => {
  assert.equal((await api().get('/uploads/images/evil.html')).status, 404);
  assert.equal((await api().get('/uploads/../package.json')).status, 404);
});

// ---------------------------------------------------------------- login + tokens

test('login returns a token with only id, role and token version; password hash never leaks', async () => {
  const res = await login('CLIENT1@test.com', 'password123');
  assert.equal(res.status, 200, res.text);
  const payload = jwt.decode(res.body.token);
  assert.deepEqual(Object.keys(payload).sort(), ['exp', 'iat', 'role', 'sub', 'tv']);
  assert.ok(!JSON.stringify(res.body).includes('password'));

  const me = await api().get('/api/me').set(auth(res.body.token));
  assert.equal(me.status, 200);
  assert.ok(!JSON.stringify(me.body).includes('password'));

  ctx.clientToken = res.body.token;
  ctx.client2Token = await tokenFor('client2@test.com');
  ctx.artistToken = await tokenFor('artist1@test.com');
  ctx.artist2Token = await tokenFor('artist2@test.com');
});

test('wrong password and unknown email both give 401 "Invalid credentials"', async () => {
  const wrongPw = await login('client2@test.com', 'nope-nope', '10.9.9.9');
  const noUser = await login('ghost@test.com', 'nope-nope', '10.9.9.9');
  assert.equal(wrongPw.status, 401);
  assert.equal(noUser.status, 401);
  assert.equal(wrongPw.body.error, noUser.body.error);
});

test('5 wrong passwords lock that email from that IP only', async () => {
  const attackerIp = '203.0.113.7';
  for (let i = 0; i < 5; i++) assert.equal((await login('client2@test.com', 'wrong-password', attackerIp)).status, 401);

  const locked = await login('client2@test.com', 'password123', attackerIp);
  assert.equal(locked.status, 429, 'even the right password is refused while locked');

  const owner = await login('client2@test.com', 'password123', '198.51.100.20');
  assert.equal(owner.status, 200, 'the real owner on another network can still log in');
});

test('forged, malformed and missing tokens are rejected', async () => {
  const forged = jwt.sign({ sub: ctx.artistId, role: 'artist' }, 'change_this_secret_in_prod_123!');
  assert.equal((await api().get('/api/me').set(auth(forged))).status, 401);
  assert.equal((await api().get('/api/me').set(auth('abc.def.ghi'))).status, 401);
  assert.equal((await api().get('/api/me')).status, 401);

  const badSub = jwt.sign({ sub: 'not-an-id', role: 'client' }, process.env.JWT_SECRET);
  assert.equal((await api().get('/api/me').set(auth(badSub))).status, 401);
});

// ---------------------------------------------------------------- artist profile

test('only artists can read and edit an artist profile', async () => {
  assert.equal((await api().get('/api/artist/me').set(auth(ctx.clientToken))).status, 403);
  assert.equal((await api().post('/api/artist/update').set(auth(ctx.clientToken)).send({ bio: 'x' })).status, 403);
  const me = await api().get('/api/artist/me').set(auth(ctx.artistToken));
  assert.equal(me.status, 200);
  assert.equal(me.body.artist.name, 'Asha Singer');
});

test('editing only the name shows up immediately in profile and search (cache cleared)', async () => {
  // Fill both caches first.
  await api().get('/api/artist/me').set(auth(ctx.artistToken));
  await api().get('/api/artists?q=Asha');

  const upd = await api().post('/api/artist/update').set(auth(ctx.artistToken)).send({ name: 'Asha Rao' });
  assert.equal(upd.status, 200, upd.text);

  const me = await api().get('/api/artist/me').set(auth(ctx.artistToken));
  assert.equal(me.body.artist.name, 'Asha Rao');
  const search = await api().get('/api/artists?q=Asha');
  assert.equal(search.body.items[0].name, 'Asha Rao');
});

test('budget updates are validated against the stored values', async () => {
  const set = await api().post('/api/artist/update').set(auth(ctx.artistToken)).send({ budget_min: 5000, budget_max: 20000 });
  assert.equal(set.status, 200, set.text);

  // Only min sent, but it is above the stored max.
  const bad = await api().post('/api/artist/update').set(auth(ctx.artistToken)).send({ budget_min: 25000 });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error, 'budget_min cannot exceed budget_max');

  assert.equal((await api().post('/api/artist/update').set(auth(ctx.artistToken)).send({ budget_max: 'abc' })).status, 400);
  assert.equal((await api().post('/api/artist/update').set(auth(ctx.artistToken)).send({ budget_max: -1 })).status, 400);

  const profile = await ArtistProfile.findOne({ user_id: ctx.artistId }).lean();
  assert.equal(profile.budget_min, 5000);
  assert.equal(profile.budget_max, 20000);
});

test('image field accepts http(s) links only; re-sending the current image keeps the file', async () => {
  const js = await api().post('/api/artist/update').set(auth(ctx.artistToken)).send({ img: 'javascript:alert(1)' });
  assert.equal(js.status, 400);

  // The dashboard sends the current full image URL back with every edit.
  const me = await api().get('/api/artist/me').set(auth(ctx.artist2Token));
  const file = path.basename(me.body.artist.img);
  const resend = await api().post('/api/artist/update').set(auth(ctx.artist2Token)).send({ img: me.body.artist.img, bio: 'Drums' });
  assert.equal(resend.status, 200, resend.text);
  assert.ok(fs.existsSync(path.join(IMAGES_DIR, file)), 'the image file must not be deleted');

  // Uploading a new photo replaces and removes the old file.
  const up = await api().post('/api/artist/update').set(auth(ctx.artist2Token)).attach('photo', PNG, { filename: 'new.png', contentType: 'image/png' });
  assert.equal(up.status, 200, up.text);
  trackImage(up.body.img);
  assert.notEqual(path.basename(up.body.img), file);
  assert.ok(!fs.existsSync(path.join(IMAGES_DIR, file)), 'old file removed');
});

// ---------------------------------------------------------------- search

test('search treats regex characters as text and returns a total for paging', async () => {
  for (const q of ['(', 'a+++++++++++++++b', '[', '.*']) {
    const res = await api().get('/api/artists').query({ q });
    assert.equal(res.status, 200, `q=${q}: ${res.text}`);
  }
  const all = await api().get('/api/artists?limit=1');
  assert.equal(all.body.items.length, 1);
  assert.equal(all.body.total, 2);
  assert.equal((await api().get('/api/artists?minBudget=abc')).status, 400);
  assert.equal((await api().get('/api/artists?limit=200')).status, 200, 'large limits are clamped, not rejected');
});

test('budget filter matches overlapping price ranges', async () => {
  const ids = async (qs) => (await api().get(`/api/artists?${qs}`)).body.items.map((a) => String(a.id));
  assert.deepEqual(await ids('minBudget=15000&maxBudget=30000'), [ctx.artistId]); // 5k-20k overlaps 15k-30k
  assert.deepEqual(await ids('minBudget=21000'), []);
  assert.deepEqual(await ids('maxBudget=4000'), []);
});

test('a newly registered artist appears in a cached search right away', async () => {
  await api().get('/api/artists'); // cache the list
  const res = await register({ role: 'artist', email: 'artist3@test.com', password: 'password123', name: 'New Dancer', category: 'Dancer' });
  assert.equal(res.status, 201);
  ctx.artist3Id = res.body.user.id;
  const list = await api().get('/api/artists');
  assert.ok(list.body.items.some((a) => a.id === ctx.artist3Id));
});

test('GET /api/artists/:id returns one artist; bad and unknown ids are 400 and 404', async () => {
  const one = await api().get(`/api/artists/${ctx.artistId}`);
  assert.equal(one.status, 200);
  assert.equal(one.body.artist.name, 'Asha Rao');
  assert.equal((await api().get('/api/artists/xyz')).status, 400);
  assert.equal((await api().get(`/api/artists/${ctx.clientId}`)).status, 404, 'a client id is not an artist');
});

// ---------------------------------------------------------------- bookings

const bookingBody = (overrides = {}) => ({
  artist_id: ctx.artistId,
  event_type: 'wedding',
  event_date: daysFromNow(30),
  event_location: 'Delhi, Grand Hotel',
  budget: '',
  message: 'Sangeet night performance',
  client_name: '',
  client_email: '',
  client_phone: '',
  ...overrides,
});
const book = (token, body) => api().post('/api/bookings').set(auth(token)).send(body);

test('booking input is validated (400, never 500)', async () => {
  const cases = [
    { artist_id: 'abc' },
    { event_date: 'not-a-date' },
    { event_date: '2020-01-01' },
    { budget: -5 },
    { event_type: 'rave' },
    { message: '' },
  ];
  for (const c of cases) {
    const res = await book(ctx.clientToken, bookingBody(c));
    assert.equal(res.status, 400, `${JSON.stringify(c)} -> ${res.status} ${res.text}`);
  }
  assert.equal((await book(ctx.clientToken, bookingBody({ artist_id: ctx.client2Id }))).status, 404, 'a client is not an artist');
});

test('artists cannot send booking requests', async () => {
  const res = await book(ctx.artist2Token, bookingBody());
  assert.equal(res.status, 403);
});

test('client books an artist; contact details default to the account (phone included)', async () => {
  const before = await api().get('/api/bookings/my-requests').set(auth(ctx.clientToken)); // fill the cache
  assert.equal(before.body.bookings.length, 0);

  const res = await book(ctx.clientToken, bookingBody());
  assert.equal(res.status, 201, res.text);
  assert.equal(res.body.booking.status, 'pending');
  assert.equal(res.body.booking.client_phone, '+91 98765 43210');
  assert.equal(res.body.booking.client_email, 'client1@test.com');
  ctx.bookingId = res.body.booking._id;

  const after = await api().get('/api/bookings/my-requests').set(auth(ctx.clientToken));
  assert.equal(after.body.bookings.length, 1, 'list cache was cleared');
});

test('the same request twice is refused, even when sent at the same moment', async () => {
  assert.equal((await book(ctx.clientToken, bookingBody())).status, 409);

  const date = daysFromNow(45);
  const results = await Promise.all([book(ctx.clientToken, bookingBody({ event_date: date })), book(ctx.clientToken, bookingBody({ event_date: date }))]);
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
  ctx.secondBookingId = results.find((r) => r.status === 201).body.booking._id;
});

test('an unavailable artist cannot be booked', async () => {
  await api().post('/api/artist/update').set(auth(ctx.artist2Token)).send({ availability: 'unavailable' });
  const res = await book(ctx.clientToken, bookingBody({ artist_id: ctx.artist2Id }));
  assert.equal(res.status, 409);
  const visible = await api().get('/api/artists?available=true');
  assert.ok(!visible.body.items.some((a) => a.id === ctx.artist2Id));
});

test('status changes follow the booking flow', async () => {
  const patch = (token, id, body) => api().patch(`/api/bookings/${id}/status`).set(auth(token)).send(body);

  assert.equal((await patch(ctx.artistToken, ctx.bookingId, { status: 'completed' })).status, 409, 'pending cannot jump to completed');
  assert.equal((await patch(ctx.artistToken, ctx.bookingId, { status: 'cancelled' })).status, 400, 'artists cannot cancel');
  assert.equal((await patch(ctx.artist2Token, ctx.bookingId, { status: 'accepted' })).status, 403, 'another artist');
  assert.equal((await patch(ctx.clientToken, ctx.bookingId, { status: 'accepted' })).status, 403, 'the client');

  const accepted = await patch(ctx.artistToken, ctx.bookingId, { status: 'accepted', artist_response: 'See you there' });
  assert.equal(accepted.status, 200, accepted.text);
  assert.ok(accepted.body.booking.responded_at);

  assert.equal((await patch(ctx.artistToken, ctx.bookingId, { status: 'accepted' })).status, 409, 'accept twice');
  assert.equal((await patch(ctx.artistToken, ctx.bookingId, { status: 'rejected' })).status, 409, 'reject after accept');

  const early = await patch(ctx.artistToken, ctx.bookingId, { status: 'completed' });
  assert.equal(early.status, 409);
  assert.match(early.body.error, /on or after the event date/);

  // (Cancelling an accepted booking is allowed, with a refund policy: see features.test.js.)
  const pending = await book(ctx.clientToken, bookingBody({ event_date: daysFromNow(50) }));
  const artistCancelsPending = await api().post(`/api/bookings/${pending.body.booking._id}/cancel`).set(auth(ctx.artistToken)).send({});
  assert.equal(artistCancelsPending.status, 409, 'artists reject a pending request; they cannot "cancel" it');

  const mine = await api().get('/api/bookings/my-requests').set(auth(ctx.clientToken));
  assert.equal(mine.body.bookings.find((b) => b._id === ctx.bookingId).status, 'accepted', 'client sees the new status at once');
});

test('an accepted booking whose date has passed can be completed', async () => {
  const past = await BookingRequest.create({
    client_id: ctx.clientId,
    artist_id: ctx.artistId,
    event_type: 'birthday',
    event_date: new Date(Date.now() - 2 * 24 * 3600 * 1000),
    event_location: 'Noida',
    message: 'Last week',
    status: 'accepted',
  });
  const res = await api().patch(`/api/bookings/${past._id}/status`).set(auth(ctx.artistToken)).send({ status: 'completed' });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.body.booking.status, 'completed');
  assert.equal(res.body.booking.is_active, false);
});

test('a client can cancel a pending request, after which the artist cannot accept it', async () => {
  const otherClient = await api().delete(`/api/bookings/${ctx.secondBookingId}`).set(auth(ctx.client2Token));
  assert.equal(otherClient.status, 403);

  const cancel = await api().delete(`/api/bookings/${ctx.secondBookingId}`).set(auth(ctx.clientToken));
  assert.equal(cancel.status, 200, cancel.text);

  const accept = await api().patch(`/api/bookings/${ctx.secondBookingId}/status`).set(auth(ctx.artistToken)).send({ status: 'accepted' });
  assert.equal(accept.status, 409);
  assert.match(accept.body.error, /cancelled/);

  // The date is free again, so the client may send a new request for it.
  const again = await book(ctx.clientToken, bookingBody({ event_date: daysFromNow(45) }));
  assert.equal(again.status, 201, again.text);
});

test('only the two people in a booking can see it', async () => {
  assert.equal((await api().get(`/api/bookings/${ctx.bookingId}`).set(auth(ctx.clientToken))).status, 200);
  assert.equal((await api().get(`/api/bookings/${ctx.bookingId}`).set(auth(ctx.artistToken))).status, 200);
  assert.equal((await api().get(`/api/bookings/${ctx.bookingId}`).set(auth(ctx.client2Token))).status, 403);
  assert.equal((await api().get('/api/bookings/xyz').set(auth(ctx.clientToken))).status, 400);
  assert.equal((await api().get(`/api/bookings/${ctx.artistId}`).set(auth(ctx.clientToken))).status, 404);
});

test('a booking still opens after the other user is deleted (no crash on null populate)', async () => {
  const res = await book(ctx.client2Token, bookingBody({ event_date: daysFromNow(60) }));
  assert.equal(res.status, 201, res.text);
  await User.deleteOne({ _id: ctx.client2Id });
  const view = await api().get(`/api/bookings/${res.body.booking._id}`).set(auth(ctx.artistToken));
  assert.equal(view.status, 200, view.text);
  assert.equal(view.body.booking.client_id, null);
});

test('booking lists are limited to the right role', async () => {
  assert.equal((await api().get('/api/bookings/received').set(auth(ctx.clientToken))).status, 403);
  assert.equal((await api().get('/api/bookings/my-requests').set(auth(ctx.artistToken))).status, 403);
  const received = await api().get('/api/bookings/received').set(auth(ctx.artistToken));
  assert.equal(received.status, 200);
  assert.ok(received.body.bookings.length >= 3);
});
