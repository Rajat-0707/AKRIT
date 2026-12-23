import mongoose from 'mongoose';

export const AVAILABILITY = ['available', 'busy', 'unavailable'];

const PointSchema = new mongoose.Schema(
  {
    type: { type: String, enum: ['Point'], required: true },
    // GeoJSON order: [longitude, latitude]
    coordinates: { type: [Number], required: true },
  },
  { _id: false }
);

const ArtistProfileSchema = new mongoose.Schema(
  {
    user_id: { type: mongoose.Schema.Types.ObjectId, ref: 'User', unique: true, required: true },
    // A path such as "/uploads/images/x.png" for our uploads, or an external http(s) URL.
    img_url: { type: String, maxlength: 500 },
    bio: { type: String, maxlength: 2000 },
    // budget_min <= budget_max is checked in artistService (a schema validator
    // here would not run on updateOne).
    budget_min: { type: Number, min: 0 },
    budget_max: { type: Number, min: 0 },
    availability_status: { type: String, enum: AVAILABILITY, default: 'available' },
    // Kept up to date from the reviews collection (see reviewService).
    rating_avg: { type: Number, min: 0, max: 5 },
    reviews_count: { type: Number, min: 0, default: 0 },
    // Set by an admin after checking the artist.
    verified: { type: Boolean, default: false },
    verified_at: { type: Date },
    // Where the artist is based, for "artists near me" search.
    location: { type: PointSchema, default: undefined },
    // Default advance asked when accepting a booking, as % of the client's budget.
    deposit_percent: { type: Number, min: 0, max: 100, default: 0 },
  },
  { timestamps: true }
);

ArtistProfileSchema.index({ location: '2dsphere' });

export default mongoose.model('ArtistProfile', ArtistProfileSchema);
