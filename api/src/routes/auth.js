import express from 'express';
import { asyncHandler } from '../lib/errors.js';
import { authRequired } from '../middleware/auth.js';
import { uploadPhoto } from '../middleware/upload.js';
import { validate } from '../middleware/validate.js';
import { loginLimiter, registerLimiter } from '../middleware/rateLimit.js';
import { registerSchema, loginSchema } from '../validators/schemas.js';
import * as auth from '../controllers/authController.js';

const router = express.Router();

// The rate limit runs before the upload, so a blocked request is never parsed.
router.post('/register', registerLimiter, uploadPhoto, validate(registerSchema), asyncHandler(auth.register));
router.post('/login', loginLimiter, validate(loginSchema), asyncHandler(auth.login));
router.get('/me', authRequired, asyncHandler(auth.me));
// Ends every session of this account (all devices), e.g. after a lost phone.
router.post('/logout-all', authRequired, asyncHandler(auth.logoutAll));

export default router;
