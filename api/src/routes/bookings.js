import express from 'express';
import { asyncHandler } from '../lib/errors.js';
import { authRequired, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import {
  createBookingSchema,
  updateBookingStatusSchema,
  cancelBookingSchema,
  idParamSchema,
  messageSchema,
  messagesQuerySchema,
  verifyPaymentSchema,
  reviewSchema,
} from '../validators/schemas.js';
import * as bookings from '../controllers/bookingController.js';

const router = express.Router();
const byId = validate(idParamSchema, 'params');

router.use('/bookings', authRequired);

// Clients send requests; artists answer them.
router.post('/bookings', requireRole('client'), validate(createBookingSchema), asyncHandler(bookings.create));
router.get('/bookings/my-requests', requireRole('client'), asyncHandler(bookings.listMine));
router.get('/bookings/received', requireRole('artist'), asyncHandler(bookings.listReceived));
router.get('/bookings/unread-messages', asyncHandler(bookings.unreadMessages));
router.get('/bookings/:id', byId, asyncHandler(bookings.getOne));
router.patch('/bookings/:id/status', requireRole('artist'), byId, validate(updateBookingStatusSchema), asyncHandler(bookings.updateStatus));

// Cancel: client (pending or accepted) or artist (accepted). DELETE kept for the existing frontend.
router.post('/bookings/:id/cancel', requireRole('client', 'artist'), byId, validate(cancelBookingSchema), asyncHandler(bookings.cancel));
router.delete('/bookings/:id', requireRole('client'), byId, asyncHandler(bookings.cancel));

// Chat (also available over Socket.io, see realtime/socket.js)
router.get('/bookings/:id/messages', byId, validate(messagesQuerySchema, 'query'), asyncHandler(bookings.messages));
router.post('/bookings/:id/messages', byId, validate(messageSchema), asyncHandler(bookings.sendMessage));
router.post('/bookings/:id/messages/read', byId, asyncHandler(bookings.readMessages));

// Deposit payment (Razorpay Checkout)
router.post('/bookings/:id/payments/order', requireRole('client'), byId, asyncHandler(bookings.createPaymentOrder));
router.post('/bookings/:id/payments/verify', requireRole('client'), byId, validate(verifyPaymentSchema), asyncHandler(bookings.verifyPayment));
router.get('/bookings/:id/payments', byId, asyncHandler(bookings.payments));

// Review after a completed booking
router.post('/bookings/:id/review', requireRole('client'), byId, validate(reviewSchema), asyncHandler(bookings.review));

export default router;
