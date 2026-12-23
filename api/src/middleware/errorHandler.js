import multer from 'multer';
import { AppError } from '../lib/errors.js';

const MULTER_MESSAGES = {
  LIMIT_FILE_SIZE: 'File too large. Maximum size is 5MB.',
  LIMIT_FILE_COUNT: 'Only one photo can be uploaded',
  LIMIT_UNEXPECTED_FILE: 'Only one file, in a field named "photo", can be uploaded',
  LIMIT_FIELD_VALUE: 'A form field is too long',
  LIMIT_FIELD_COUNT: 'Too many form fields',
};

export function notFoundHandler(req, res) {
  res.status(404).json({ success: false, error: `Route not found: ${req.method} ${req.path}` });
}

// One place that turns every error into the same JSON shape:
// { success: false, error: "message", details?: [...] }
// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);

  let status = 500;
  let message = 'Something went wrong';
  let details;

  if (err instanceof AppError) {
    status = err.status;
    message = err.message;
    details = err.details;
  } else if (err instanceof multer.MulterError) {
    status = 400;
    message = MULTER_MESSAGES[err.code] || 'Upload failed';
  } else if (err.type === 'entity.parse.failed') {
    status = 400;
    message = 'Request body is not valid JSON';
  } else if (err.type === 'entity.too.large') {
    status = 413;
    message = 'Request body is too large';
  } else if (err.name === 'CastError') {
    status = 400;
    message = `Invalid ${err.path}`;
  } else if (err.name === 'ValidationError') {
    status = 400;
    message = Object.values(err.errors)[0]?.message || 'Invalid data';
  } else if (err.code === 11000) {
    status = 409;
    message = err.keyPattern?.email ? 'Email already registered' : 'This already exists';
  }

  if (status >= 500) console.error(`${req.method} ${req.originalUrl} failed:`, err);

  res.status(status).json({ success: false, error: message, ...(details && { details }) });
}
