import mongoose from 'mongoose';

// Chat between the client and the artist of one booking.
const MessageSchema = new mongoose.Schema(
  {
    booking_id: { type: mongoose.Schema.Types.ObjectId, ref: 'BookingRequest', required: true },
    sender_id: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    recipient_id: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    body: { type: String, required: true, trim: true, maxlength: 2000 },
    read_at: { type: Date },
  },
  { timestamps: true }
);

MessageSchema.index({ booking_id: 1, createdAt: 1 });
// Unread count per user.
MessageSchema.index({ recipient_id: 1, read_at: 1 });

export default mongoose.model('Message', MessageSchema);
