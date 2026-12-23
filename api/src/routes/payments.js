import express from 'express';
import { asyncHandler } from '../lib/errors.js';
import { handleWebhook } from '../services/paymentService.js';

// Razorpay webhook. Mounted before express.json(): the signature is computed
// over the exact raw bytes Razorpay sent, so the body must not be re-parsed first.
const router = express.Router();

router.post(
  '/payments/webhook',
  express.raw({ type: 'application/json', limit: '1mb' }),
  asyncHandler(async (req, res) => {
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
    const result = await handleWebhook(body, req.get('x-razorpay-signature'), req.get('x-razorpay-event-id'));
    res.json({ success: true, ...result });
  })
);

export default router;
