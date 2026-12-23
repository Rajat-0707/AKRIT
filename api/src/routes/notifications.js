import express from 'express';
import { asyncHandler } from '../lib/errors.js';
import { authRequired } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { idParamSchema, notificationsQuerySchema } from '../validators/schemas.js';
import * as notifications from '../services/notificationService.js';

// The bell icon. New ones also arrive live over Socket.io ("notification" event).
const router = express.Router();
router.use('/notifications', authRequired);

router.get(
  '/notifications',
  validate(notificationsQuerySchema, 'query'),
  asyncHandler(async (req, res) => res.json({ success: true, ...(await notifications.list(req.user.id, req.valid.query)) }))
);
router.post(
  '/notifications/read-all',
  asyncHandler(async (req, res) => res.json({ success: true, marked: await notifications.markAllRead(req.user.id) }))
);
router.post(
  '/notifications/:id/read',
  validate(idParamSchema, 'params'),
  asyncHandler(async (req, res) => res.json({ success: true, notification: await notifications.markRead(req.user.id, req.valid.params.id) }))
);

export default router;
