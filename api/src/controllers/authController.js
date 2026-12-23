import * as authService from '../services/authService.js';

export async function register(req, res) {
  const result = await authService.register(req.valid.body, req.file);
  res.status(201).json({ success: true, ...result });
}

export async function login(req, res) {
  const result = await authService.login(req.valid.body, req.ip);
  res.json({ success: true, ...result });
}

export async function logoutAll(req, res) {
  await authService.logoutEverywhere(req.user.id);
  res.json({ success: true, message: 'Logged out on all devices' });
}

export async function me(req, res) {
  const user = await authService.me(req.user.id);
  res.json({ success: true, user });
}
