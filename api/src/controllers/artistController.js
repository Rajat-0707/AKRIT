import * as artistService from '../services/artistService.js';
import * as calendarService from '../services/calendarService.js';
import * as reviewService from '../services/reviewService.js';
import * as analyticsService from '../services/analyticsService.js';

export async function search(req, res) {
  res.json(await artistService.search(req.valid.query));
}

export async function getPublicProfile(req, res) {
  const artist = await artistService.getPublicProfile(req.valid.params.id);
  res.json({ success: true, artist });
}

export async function publicCalendar(req, res) {
  res.json({ success: true, ...(await calendarService.publicCalendar(req.valid.params.id, req.valid.query)) });
}

export async function reviews(req, res) {
  res.json({ success: true, ...(await reviewService.listForArtist(req.valid.params.id, req.valid.query)) });
}

export async function getOwnProfile(req, res) {
  const artist = await artistService.getOwnProfile(req.user.id);
  res.json({ success: true, artist });
}

export async function updateOwnProfile(req, res) {
  const result = await artistService.updateOwnProfile(req.user.id, req.valid.body, req.file);
  res.json({ success: true, ...result });
}

export async function listBlocks(req, res) {
  res.json({ success: true, blocks: await calendarService.listBlocks(req.user.id, req.valid.query) });
}

export async function blockDays(req, res) {
  const blocked = await calendarService.blockDays(req.user.id, req.valid.body.dates, req.valid.body.reason);
  res.status(201).json({ success: true, blocked });
}

export async function unblockDay(req, res) {
  await calendarService.unblockDay(req.user.id, req.valid.params.date);
  res.json({ success: true });
}

export async function replyToReview(req, res) {
  res.json({ success: true, review: await reviewService.reply(req.user.id, req.valid.params.id, req.valid.body.reply) });
}

export async function analytics(req, res) {
  res.json({ success: true, analytics: await analyticsService.forArtist(req.user.id, req.valid.query.months) });
}
