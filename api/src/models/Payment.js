import mongoose from 'mongoose';

export const PAYMENT_RECORD_STATUSES = ['created', 'paid', 'failed', 'refund_pending', 'refunded', 'partially_refunded'];

// One payment attempt (a Razorpay order) for a booking deposit. Amounts are in
// paise, as Razorpay expects, so there is never a rounding error.
const PaymentSchema = new mongoose.Schema(
  {
    booking_id: { type: mongoose.Schema.Types.ObjectId, ref: 'BookingRequest', required: true },
    client_id: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    artist_id: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    provider: { type: String, enum: ['razorpay', 'demo'], required: true },
    order_id: { type: String, required: true, unique: true },
    payment_id: { type: String },
    amount: { type: Number, required: true, min: 100 }, // paise
    currency: { type: String, default: 'INR' },
    status: { type: String, enum: PAYMENT_RECORD_STATUSES, default: 'created' },
    paid_at: { type: Date },
    refund_amount: { type: Number, min: 0, default: 0 }, // paise
    refund_id: { type: String },
    refunded_at: { type: Date },
    failure_reason: { type: String, maxlength: 500 },
  },
  { timestamps: true }
);

PaymentSchema.index({ booking_id: 1, createdAt: -1 });
PaymentSchema.index({ payment_id: 1 }, { unique: true, partialFilterExpression: { payment_id: { $type: 'string' } } });
PaymentSchema.index({ status: 1, paid_at: -1 });

export default mongoose.model('Payment', PaymentSchema);
