import mongoose from 'mongoose';

// A client's review of a completed booking. One per booking.
const ReviewSchema = new mongoose.Schema(
  {
    booking_id: { type: mongoose.Schema.Types.ObjectId, ref: 'BookingRequest', required: true, unique: true },
    artist_id: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    client_id: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    rating: { type: Number, required: true, min: 1, max: 5 },
    comment: { type: String, trim: true, maxlength: 1000 },
    artist_reply: { type: String, trim: true, maxlength: 1000 },
    replied_at: { type: Date },
    // Hidden by an admin (abuse, spam). Hidden reviews do not count in the rating.
    hidden: { type: Boolean, default: false },
  },
  { timestamps: true }
);

ReviewSchema.index({ artist_id: 1, hidden: 1, createdAt: -1 });

export default mongoose.model('Review', ReviewSchema);
