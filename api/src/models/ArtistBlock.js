import mongoose from 'mongoose';

// A day the artist marked as not available (holiday, personal event, another gig).
const ArtistBlockSchema = new mongoose.Schema(
  {
    artist_id: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    date: { type: Date, required: true }, // midnight UTC
    reason: { type: String, trim: true, maxlength: 200 },
  },
  { timestamps: true }
);

ArtistBlockSchema.index({ artist_id: 1, date: 1 }, { unique: true });

export default mongoose.model('ArtistBlock', ArtistBlockSchema);
