import bcrypt from 'bcryptjs';
import User from '../models/User.js';
import ArtistProfile from '../models/ArtistProfile.js';
import { signToken, forgetAuthState } from '../middleware/auth.js';
import { conflict, forbidden, notFound, unauthorized, tooManyRequests } from '../lib/errors.js';
import { saveImage, deleteImage, publicImageUrl } from '../lib/images.js';
import { bumpSearchVersion } from './artistService.js';
import * as loginGuard from './loginGuard.js';

const BCRYPT_ROUNDS = 10;
// Compared against when the email does not exist, so a wrong email takes as
// long as a wrong password and response time does not reveal who has an account.
const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', BCRYPT_ROUNDS);

const FIELDS_BY_ROLE = {
  artist: ['name', 'phone', 'category', 'city', 'portfolio_url'],
  client: ['name', 'phone', 'business_type', 'address_line', 'city', 'state_region', 'postal_code', 'country'],
};

const publicUser = (user) => ({ id: user._id, role: user.role, email: user.email, name: user.name || null });

export async function register(data, photo) {
  if (await User.exists({ email: data.email })) throw conflict('Email already registered');

  const fields = {};
  for (const key of FIELDS_BY_ROLE[data.role]) if (data[key] !== undefined) fields[key] = data[key];

  const password_hash = await bcrypt.hash(data.password, BCRYPT_ROUNDS);
  // Everything is validated by now, so this is the first point a file is written.
  const imgPath = data.role === 'artist' && photo ? await saveImage(photo.buffer) : null;

  let user;
  try {
    user = await User.create({ role: data.role, email: data.email, password_hash, ...fields });
    // Every artist gets a profile, with or without a photo.
    if (data.role === 'artist') await ArtistProfile.create({ user_id: user._id, img_url: imgPath || undefined });
  } catch (err) {
    // Undo the half-done signup. (A MongoDB transaction would also work, but it
    // needs a replica set; this keeps local development on a plain mongod.)
    if (user) await User.deleteOne({ _id: user._id }).catch(() => {});
    if (imgPath) await deleteImage(imgPath);
    throw err; // a duplicate email from a parallel signup becomes 409 in the error handler
  }

  if (data.role === 'artist') await bumpSearchVersion(); // new artists show up in search right away

  return { user: publicUser(user), ...(imgPath && { img: publicImageUrl(imgPath) }) };
}

export async function login({ email, password, role }, ip) {
  if (await loginGuard.isLocked(email, ip)) {
    throw tooManyRequests(`Too many failed login attempts. Try again in ${loginGuard.lockMinutes} minutes.`);
  }

  const user = await User.findOne({ email }).select('+password_hash');
  const passwordOk = await bcrypt.compare(password, user?.password_hash ?? DUMMY_HASH);

  if (!user || !passwordOk || (role && user.role !== role)) {
    await loginGuard.recordFailure(email, ip);
    throw unauthorized('Invalid credentials');
  }
  // Checked only after the password, so a ban does not reveal that the email exists.
  if (user.status === 'banned') throw forbidden('This account has been suspended');

  await loginGuard.clearFailures(email, ip);
  await User.updateOne({ _id: user._id }, { $set: { last_login_at: new Date() } });
  return { token: signToken(user), user: publicUser(user) };
}

// Ends every session of this user: tokens issued before now stop working.
export async function logoutEverywhere(userId) {
  await User.updateOne({ _id: userId }, { $inc: { token_version: 1 } });
  await forgetAuthState(userId);
}

export async function me(userId) {
  const user = await User.findById(userId).select('role name email').lean();
  if (!user) throw notFound('User not found');
  return publicUser(user);
}
