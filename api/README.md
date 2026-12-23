# AKRIT API

Backend for AKRIT, a platform where clients find artists (singers, DJs, dancers, bands)
and book them for events. Node.js, Express, MongoDB (Mongoose), Redis, BullMQ, Socket.io.

## Features

- **Accounts:** client / artist / admin roles, JWT auth with instant session revocation
  (ban, "log out all devices"), login lockout per account and IP.
- **Search:** text, category, city, price-range overlap, "near me" geo search (MongoDB
  `$geoNear`), sort by distance / rating / price, verified-only filter, Redis-cached.
- **Booking flow:** an enforced state machine (pending, accepted, rejected, completed,
  cancelled, expired) with atomic transitions.
- **Availability calendar:** artists block days; an accepted booking takes the day. A partial
  unique index makes a double booking impossible, even with two accepts at the same moment,
  and other requests for that day are declined automatically.
- **Deposits with Razorpay:** order creation, Checkout signature check, signed and idempotent
  webhooks, and a refund policy on cancellation. Refunds run as retried background jobs.
  A demo gateway is used when no keys are set.
- **Reviews and ratings:** one review per completed booking, artist replies, admin moderation;
  the average is recomputed from the reviews so it cannot drift.
- **Real-time chat and notifications:** Socket.io with JWT handshake, per-user rooms, read
  receipts and typing events; the Redis adapter makes it work across several API instances.
- **Background jobs (BullMQ):** emails with retries, refunds, an hourly job that expires
  unanswered requests and sends next-day reminders.
- **Admin API:** stats, user search, ban/unban, artist verification, review moderation,
  bookings overview, audit log of every admin action.
- **Artist analytics:** requests per month, acceptance rate, average response time,
  earnings, deposits, rating breakdown (one `$facet` aggregation, cached).

Redis is optional: without it the API keeps working. Caching is skipped, jobs run inside the
API process, and sockets work on a single instance.

## Run it

```bash
npm install
cp .env.example .env                    # set MONGO_URI and JWT_SECRET (32+ characters)
npm run dev                             # API + sockets + job worker on http://localhost:4000
npm run create:admin -- you@mail.com "long-admin-password"
npm test                                # 56 end-to-end tests (local MongoDB, wiped test DB)
TEST_REDIS_URL=redis://127.0.0.1:1 npm test   # the same tests with Redis down
```

To run the job worker as its own process: start the API with `RUN_WORKER=false`, and run `npm run worker`.

## Layout

```
src/
  index.js            HTTP server + Socket.io + jobs, graceful shutdown
  worker.js           standalone job worker
  app.js              Express app: security headers, CORS, rate limit, routes, errors
  config.js           every setting, checked at startup
  routes/             URL -> middleware -> controller
  controllers/        read the request, call a service, send the response
  services/           business rules (booking flow, payments, calendar, chat, reviews, ...)
  jobs/               BullMQ queue, worker and job processors
  realtime/           Socket.io server
  validators/         zod schemas for every body and query string
  middleware/         auth + roles, validation, upload, rate limits, errors
  models/             Mongoose schemas and indexes
  lib/                db, redis, mailer, images, dates, error types
test/                 node:test + supertest + socket.io-client
scripts/              create-admin.js, check-artists.js
```

## Endpoints

All responses are JSON. Errors: `{ "success": false, "error": "...", "details"?: [...] }`.

**Auth**

| Method | Path | Who | What |
|---|---|---|---|
| POST | `/api/register` | anyone | Client or artist account (artists may attach `photo`) |
| POST | `/api/login` | anyone | Returns a JWT |
| GET | `/api/me` | logged in | Current user |
| POST | `/api/logout-all` | logged in | End every session of this account |

**Artists (public)**

| Method | Path | What |
|---|---|---|
| GET | `/api/artists` | Search: `q, service, location, minBudget, maxBudget, available, verified, lat, lng, radiusKm, sort, limit, offset` |
| GET | `/api/artists/:id` | One artist |
| GET | `/api/artists/:id/calendar?from&to` | Days the artist cannot take |
| GET | `/api/artists/:id/reviews?page&limit` | Reviews with average and star breakdown |

**Artist (own account)**

| Method | Path | What |
|---|---|---|
| GET | `/api/artist/me` | Own profile |
| POST | `/api/artist/update` | Profile, photo, budget, availability, `latitude/longitude`, `deposit_percent` |
| GET / POST | `/api/artist/blocks` | List / block days (`{ dates: [...], reason }`) |
| DELETE | `/api/artist/blocks/:date` | Unblock a day |
| POST | `/api/artist/reviews/:id/reply` | Reply to a review |
| GET | `/api/artist/analytics?months=6` | Dashboard numbers |

**Bookings**

| Method | Path | Who | What |
|---|---|---|---|
| POST | `/api/bookings` | client | Send a request |
| GET | `/api/bookings/my-requests` | client | Requests I sent |
| GET | `/api/bookings/received` | artist | Requests I received |
| GET | `/api/bookings/:id` | its client or artist | One booking |
| PATCH | `/api/bookings/:id/status` | its artist | `accepted` (+ `deposit_amount`), `rejected`, `completed` |
| POST | `/api/bookings/:id/cancel` | client or artist | Cancel (refund policy applies) |
| GET / POST | `/api/bookings/:id/messages` | its client or artist | Chat history / send |
| POST | `/api/bookings/:id/messages/read` | its client or artist | Mark chat read |
| GET | `/api/bookings/unread-messages` | logged in | Unread count per chat |
| POST | `/api/bookings/:id/payments/order` | its client | Create the Razorpay order for the deposit |
| POST | `/api/bookings/:id/payments/verify` | its client | Confirm with Checkout's signature |
| GET | `/api/bookings/:id/payments` | its client or artist | Payment history |
| POST | `/api/bookings/:id/review` | its client | Review a completed booking |
| POST | `/api/payments/webhook` | Razorpay | Signed webhook (`payment.captured`, `payment.failed`, `refund.processed`) |

**Notifications:** `GET /api/notifications?unread=true`, `POST /api/notifications/:id/read`, `POST /api/notifications/read-all`

**Admin** (admin token): `GET /api/admin/stats`, `GET /api/admin/users`, `PATCH /api/admin/users/:id/status`,
`PATCH /api/admin/artists/:id/verify`, `PATCH /api/admin/reviews/:id`, `GET /api/admin/bookings`, `GET /api/admin/audit-log`

**Socket.io:** connect with `io(API_URL, { auth: { token } })`.
Server sends `notification`, `chat:message`, `chat:read`, `chat:typing`.
Client sends `chat:send {booking_id, body}`, `chat:read {booking_id}`, `chat:typing {booking_id}` (with acknowledgement).

## Booking flow

```
pending --accept--> accepted --complete (on/after the day)--> completed --> review
pending --reject--> rejected
pending --cancel (client)--> cancelled
accepted --cancel (client or artist)--> cancelled   + deposit refund by policy
pending --no answer in 14 days / date passed (job)--> expired
```

Every change is one atomic `findOneAndUpdate` with the allowed current status in its filter.

Deposit refund policy: the artist cancels, or the client cancels 7 or more days before the event,
gives a full refund. A later client cancellation keeps the deposit. Refunds are always full
amounts, so a retried refund job can never refund twice.

## Caching (Redis)

| Key | TTL | Cleared when |
|---|---|---|
| `artist:me:<id>`, `artist:public:<id>` | 1 hour | the artist edits anything, gets a review, is verified or banned |
| `artists:search:v<version>:<params>` | 10 minutes | version bumped on any artist change or signup |
| `bookings:client:<id>`, `bookings:artist:<id>` | 5 minutes | a booking of theirs changes |
| `auth:<id>` | 5 minutes | ban, unban, log out everywhere |
| `analytics:<id>:<months>` | 10 minutes | (expires) |
