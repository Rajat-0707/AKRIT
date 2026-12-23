import express from 'express';
import { asyncHandler } from '../lib/errors.js';
import { validate } from '../middleware/validate.js';
import { artistSearchSchema, idParamSchema, calendarQuerySchema, pageSchema } from '../validators/schemas.js';
import * as artists from '../controllers/artistController.js';

// Public artist search and profiles (no login needed).
const router = express.Router();
const byId = validate(idParamSchema, 'params');

router.get('/artists', validate(artistSearchSchema, 'query'), asyncHandler(artists.search));
// One artist by id. The profile page can use this instead of downloading the
// whole list and searching it (which misses artists past the first 100).
router.get('/artists/:id', byId, asyncHandler(artists.getPublicProfile));
// Days the artist cannot take (blocked or already booked).
router.get('/artists/:id/calendar', byId, validate(calendarQuerySchema, 'query'), asyncHandler(artists.publicCalendar));
router.get('/artists/:id/reviews', byId, validate(pageSchema, 'query'), asyncHandler(artists.reviews));

export default router;
