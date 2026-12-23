import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { config } from '../config.js';
import { badRequest } from './errors.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const UPLOADS_DIR = path.join(here, '..', '..', 'uploads');
const IMAGES_DIR = path.join(UPLOADS_DIR, 'images');
fs.mkdirSync(IMAGES_DIR, { recursive: true });

const LOCAL_PATH = /^\/uploads\/images\/[A-Za-z0-9._-]+\.(jpg|jpeg|png|webp)$/;

// Decide the file type from the file's first bytes, not from the name or the
// Content-Type the browser sent (both are chosen by the client and can lie).
export function detectImageType(buffer) {
  if (!buffer || buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg';
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

// Writes an uploaded photo (held in memory by multer) to disk and returns the
// path to store in the database, e.g. "/uploads/images/artist-<uuid>.png".
export async function saveImage(buffer) {
  const type = detectImageType(buffer);
  if (!type) throw badRequest('Photo must be a JPG, PNG or WebP image');
  const name = `artist-${crypto.randomUUID()}.${type}`;
  await fs.promises.writeFile(path.join(IMAGES_DIR, name), buffer, { flag: 'wx' });
  return `/uploads/images/${name}`;
}

// Removes a photo this server stored. External URLs are left alone.
export async function deleteImage(stored) {
  const local = toLocalPath(stored);
  if (!local) return;
  try {
    await fs.promises.unlink(path.join(UPLOADS_DIR, local.replace(/^\/uploads\//, '')));
  } catch (err) {
    if (err.code !== 'ENOENT') console.error('Could not delete image', local, err.message);
  }
}

// Old rows hold full URLs such as "http://localhost:4000/uploads/images/x.jpg".
// Turn any URL that points at our own uploads folder back into the local path.
function toLocalPath(value) {
  if (!value) return null;
  if (LOCAL_PATH.test(value)) return value;
  try {
    const url = new URL(value);
    const ownHost = url.origin === config.publicUrl || ['localhost', '127.0.0.1'].includes(url.hostname);
    if (ownHost && LOCAL_PATH.test(url.pathname)) return url.pathname;
  } catch {
    /* not a URL */
  }
  return null;
}

// True when two stored values point at the same image (a legacy full URL and
// the path of the same upload count as the same image).
export function sameImage(a, b) {
  if (!a || !b) return a === b;
  return (toLocalPath(a) ?? a) === (toLocalPath(b) ?? b);
}

// Checks an image value sent by the client: "" clears it, our own upload URLs
// are stored as a path, other images must be plain http(s) links.
export function normalizeImageInput(value) {
  const v = String(value ?? '').trim();
  if (v === '') return null;
  const local = toLocalPath(v);
  if (local) return local;
  let url;
  try {
    url = new URL(v);
  } catch {
    throw badRequest('Image must be a valid http(s) URL');
  }
  if (!['http:', 'https:'].includes(url.protocol)) throw badRequest('Image must be a valid http(s) URL');
  if (v.length > 500) throw badRequest('Image URL is too long');
  return url.href;
}

// The URL the frontend should load: built from PUBLIC_URL so it works on any host.
export function publicImageUrl(stored) {
  if (!stored) return null;
  const local = toLocalPath(stored);
  return local ? `${config.publicUrl}${local}` : stored;
}
