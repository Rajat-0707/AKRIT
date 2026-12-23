import mongoose from 'mongoose';

export const NOTIFICATION_TYPES = [
  'booking_request',
  'booking_accepted',
  'booking_rejected',
  'booking_cancelled',
  'booking_completed',
  'booking_expired',
  'booking_reminder',
  'payment_received',
  'payment_refunded',
  'new_message',
  'new_review',
  'review_reply',
  'artist_verified',
];

const NotificationSchema = new mongoose.Schema(
  {
    user_id: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    type: { type: String, enum: NOTIFICATION_TYPES, required: true },
    title: { type: String, required: true, maxlength: 200 },
    body: { type: String, maxlength: 1000 },
    // Ids the frontend needs to open the right page, e.g. { booking_id }.
    data: { type: mongoose.Schema.Types.Mixed },
    read_at: { type: Date },
  },
  { timestamps: true }
);

NotificationSchema.index({ user_id: 1, createdAt: -1 });
NotificationSchema.index({ user_id: 1, read_at: 1 });
// Old notifications are deleted by MongoDB after 90 days.
NotificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 3600 });

export default mongoose.model('Notification', NotificationSchema);
