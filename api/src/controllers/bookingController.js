import * as bookingService from '../services/bookingService.js';
import * as chatService from '../services/chatService.js';
import * as paymentService from '../services/paymentService.js';
import * as reviewService from '../services/reviewService.js';

export async function create(req, res) {
  const booking = await bookingService.create(req.user.id, req.valid.body);
  res.status(201).json({ success: true, booking, message: 'Booking request sent successfully' });
}

export async function listMine(req, res) {
  const bookings = await bookingService.listForClient(req.user.id);
  res.json({ success: true, bookings });
}

export async function listReceived(req, res) {
  const bookings = await bookingService.listForArtist(req.user.id);
  res.json({ success: true, bookings });
}

export async function getOne(req, res) {
  const booking = await bookingService.getForParticipant(req.user, req.valid.params.id);
  res.json({ success: true, booking });
}

export async function updateStatus(req, res) {
  const booking = await bookingService.updateStatus(req.user.id, req.valid.params.id, req.valid.body);
  res.json({ success: true, booking, message: 'Booking status updated' });
}

export async function cancel(req, res) {
  const { booking, refund } = await bookingService.cancel(req.user, req.valid.params.id, req.valid.body?.reason);
  res.json({ success: true, booking, refund, message: 'Booking cancelled successfully' });
}

// ---------- chat ----------

export async function messages(req, res) {
  res.json({ success: true, ...(await chatService.list(req.user, req.valid.params.id, req.valid.query)) });
}

export async function sendMessage(req, res) {
  const message = await chatService.send(req.user, req.valid.params.id, req.valid.body.body);
  res.status(201).json({ success: true, message });
}

export async function readMessages(req, res) {
  res.json({ success: true, marked: await chatService.markRead(req.user, req.valid.params.id) });
}

export async function unreadMessages(req, res) {
  res.json({ success: true, chats: await chatService.unreadCounts(req.user.id) });
}

// ---------- payments ----------

export async function createPaymentOrder(req, res) {
  res.status(201).json({ success: true, order: await paymentService.createOrder(req.user.id, req.valid.params.id) });
}

export async function verifyPayment(req, res) {
  const payment = await paymentService.verifyCheckout(req.user.id, req.valid.params.id, req.valid.body);
  res.json({ success: true, payment: { order_id: payment.order_id, payment_id: payment.payment_id, status: payment.status } });
}

export async function payments(req, res) {
  res.json({ success: true, payments: await paymentService.listForBooking(req.user, req.valid.params.id) });
}

// ---------- reviews ----------

export async function review(req, res) {
  res.status(201).json({ success: true, review: await reviewService.create(req.user.id, req.valid.params.id, req.valid.body) });
}
