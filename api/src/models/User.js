import mongoose from 'mongoose';

export const ROLES = ['artist', 'client', 'admin'];

const UserSchema = new mongoose.Schema(
  {
    // "admin" cannot sign up; it is given with `npm run create:admin`.
    role: { type: String, enum: ROLES, required: true },
    name: { type: String, trim: true, maxlength: 80 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 254 },
    phone: { type: String, trim: true, maxlength: 20 },
    category: { type: String, trim: true, maxlength: 60 },
    city: { type: String, trim: true, maxlength: 80 },
    portfolio_url: { type: String, trim: true, maxlength: 500 },
    business_type: { type: String, trim: true, maxlength: 80 },
    address_line: { type: String, trim: true, maxlength: 200 },
    state_region: { type: String, trim: true, maxlength: 80 },
    postal_code: { type: String, trim: true, maxlength: 20 },
    country: { type: String, trim: true, maxlength: 60 },
    // Never returned by a query unless asked for with .select('+password_hash').
    password_hash: { type: String, required: true, select: false },

    status: { type: String, enum: ['active', 'banned'], default: 'active' },
    banned_reason: { type: String, maxlength: 500 },
    // Part of every token. Raising it logs the user out everywhere (ban, "log out all devices").
    token_version: { type: Number, default: 0 },
    last_login_at: { type: Date },
  },
  { timestamps: true }
);

// Artist search filters on role and sorts newest first.
UserSchema.index({ role: 1, _id: -1 });

export default mongoose.model('User', UserSchema);
