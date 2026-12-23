import multer from 'multer';
import { badRequest } from '../lib/errors.js';

const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

// The photo is kept in memory and written to disk only after the request has
// passed validation (see lib/images.js saveImage), so a failed or rejected
// request never leaves a file behind. Its real type is checked from its bytes.
const multerPhoto = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 30, fieldSize: 10 * 1024 },
  fileFilter(_req, file, cb) {
    if (!ALLOWED_TYPES.includes(file.mimetype)) {
      return cb(badRequest('Photo must be a JPG, PNG or WebP image'));
    }
    cb(null, true);
  },
}).single('photo');

// Parses multipart/form-data with an optional "photo" file. JSON requests pass through.
export function uploadPhoto(req, res, next) {
  multerPhoto(req, res, next);
}
