import express from 'express';
import { asyncHandler } from '../lib/errors.js';
import { authRequired, requireRole } from '../middleware/auth.js';
import { uploadPhoto } from '../middleware/upload.js';
import { validate } from '../middleware/validate.js';
import {
  artistUpdateSchema,
  calendarQuerySchema,
  blockDaysSchema,
  dateParamSchema,
  idParamSchema,
  replySchema,
  analyticsQuerySchema,
} from '../validators/schemas.js';
import * as artists from '../controllers/artistController.js';

// The logged-in artist's own profile, calendar, reviews and analytics.
const router = express.Router();
const artistOnly = [authRequired, requireRole('artist')];

router.get('/artist/me', ...artistOnly, asyncHandler(artists.getOwnProfile));
router.post('/artist/update', ...artistOnly, uploadPhoto, validate(artistUpdateSchema), asyncHandler(artists.updateOwnProfile));

router.get('/artist/blocks', ...artistOnly, validate(calendarQuerySchema, 'query'), asyncHandler(artists.listBlocks));
router.post('/artist/blocks', ...artistOnly, validate(blockDaysSchema), asyncHandler(artists.blockDays));
router.delete('/artist/blocks/:date', ...artistOnly, validate(dateParamSchema, 'params'), asyncHandler(artists.unblockDay));

router.post('/artist/reviews/:id/reply', ...artistOnly, validate(idParamSchema, 'params'), validate(replySchema), asyncHandler(artists.replyToReview));

router.get('/artist/analytics', ...artistOnly, validate(analyticsQuerySchema, 'query'), asyncHandler(artists.analytics));

export default router;
