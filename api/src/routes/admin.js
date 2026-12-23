import express from 'express';
import { asyncHandler } from '../lib/errors.js';
import { authRequired, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import {
  adminUsersQuerySchema,
  userStatusSchema,
  verifyArtistSchema,
  reviewVisibilitySchema,
  adminBookingsQuerySchema,
  auditQuerySchema,
  idParamSchema,
} from '../validators/schemas.js';
import * as admin from '../services/adminService.js';

// Admin API. Every route needs an admin token; every change is audit-logged.
const router = express.Router();
const byId = validate(idParamSchema, 'params');
router.use('/admin', authRequired, requireRole('admin'));

router.get(
  '/admin/stats',
  asyncHandler(async (_req, res) => res.json({ success: true, stats: await admin.stats() }))
);
router.get(
  '/admin/users',
  validate(adminUsersQuerySchema, 'query'),
  asyncHandler(async (req, res) => res.json({ success: true, ...(await admin.listUsers(req.valid.query)) }))
);
router.patch(
  '/admin/users/:id/status',
  byId,
  validate(userStatusSchema),
  asyncHandler(async (req, res) =>
    res.json({ success: true, user: await admin.setUserStatus(req.user, req.valid.params.id, req.valid.body, req.ip) })
  )
);
router.patch(
  '/admin/artists/:id/verify',
  byId,
  validate(verifyArtistSchema),
  asyncHandler(async (req, res) =>
    res.json({ success: true, artist: await admin.verifyArtist(req.user, req.valid.params.id, req.valid.body.verified, req.ip) })
  )
);
router.patch(
  '/admin/reviews/:id',
  byId,
  validate(reviewVisibilitySchema),
  asyncHandler(async (req, res) =>
    res.json({ success: true, review: await admin.setReviewHidden(req.user, req.valid.params.id, req.valid.body.hidden, req.ip) })
  )
);
router.get(
  '/admin/bookings',
  validate(adminBookingsQuerySchema, 'query'),
  asyncHandler(async (req, res) => res.json({ success: true, ...(await admin.listBookings(req.valid.query)) }))
);
router.get(
  '/admin/audit-log',
  validate(auditQuerySchema, 'query'),
  asyncHandler(async (req, res) => res.json({ success: true, ...(await admin.auditLog(req.valid.query)) }))
);

export default router;
