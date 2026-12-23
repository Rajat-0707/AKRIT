import mongoose from 'mongoose';

// Razorpay may deliver the same webhook more than once. Each event id is stored
// once (unique index), so a repeat delivery is recognised and skipped.
const WebhookEventSchema = new mongoose.Schema(
  {
    event_id: { type: String, required: true, unique: true },
    event: { type: String, required: true },
  },
  { timestamps: true }
);

WebhookEventSchema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 24 * 3600 });

export default mongoose.model('WebhookEvent', WebhookEventSchema);
