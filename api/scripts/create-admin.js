// Creates an admin account, or makes an existing account an admin.
// Usage: npm run create:admin -- admin@example.com "a-strong-password"
import 'dotenv/config';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import User from '../src/models/User.js';

const [email, password] = process.argv.slice(2);
if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
  console.error('Usage: npm run create:admin -- <email> <password>');
  process.exit(1);
}
if (!process.env.MONGO_URI) {
  console.error('MONGO_URI is not set');
  process.exit(1);
}

try {
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 10000 });
  const normalized = email.trim().toLowerCase();
  const existing = await User.findOne({ email: normalized });

  if (existing) {
    // Changing the role also ends the user's current sessions (token_version).
    await User.updateOne({ _id: existing._id }, { $set: { role: 'admin', status: 'active' }, $inc: { token_version: 1 } });
    console.log(`${normalized} is now an admin (was ${existing.role}). Log in again to get an admin token.`);
  } else {
    if (!password || password.length < 12) {
      console.error('Give a password of at least 12 characters for a new admin.');
      process.exitCode = 1;
    } else {
      await User.create({ role: 'admin', email: normalized, name: 'Admin', password_hash: await bcrypt.hash(password, 10) });
      console.log(`Admin ${normalized} created.`);
    }
  }
} catch (err) {
  console.error('Failed:', err.message);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
