import mongoose from 'mongoose';
import { config } from '../config.js';

export async function connectDB(uri = config.mongoUri) {
  if (mongoose.connection.readyState === 1) return;
  mongoose.set('strictQuery', true);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
  if (!config.isTest) console.log(`MongoDB connected: ${mongoose.connection.name}`);
}

export async function disconnectDB() {
  await mongoose.disconnect();
}

export function dbReady() {
  return mongoose.connection.readyState === 1;
}

// 24 hex characters. mongoose.isValidObjectId() also accepts any 12-character
// string, which is not what an id from a URL should look like.
export function isObjectId(value) {
  return typeof value === 'string' && /^[a-f\d]{24}$/i.test(value);
}
