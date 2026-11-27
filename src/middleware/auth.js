import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { query } from '../db/index.js';
import { forbidden, unauthorized } from '../lib/errors.js';

export function signToken(user) {
  return jwt.sign({ sub: user.id, role: user.role }, config.jwtSecret, { expiresIn: config.jwtTtl });
}

export async function authenticate(req, _res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return next(unauthorized());
  let payload;
  try {
    payload = jwt.verify(token, config.jwtSecret);
  } catch {
    return next(unauthorized('Сессия недействительна, войдите заново'));
  }
  // Re-read the user so deactivation and role changes apply immediately.
  const { rows } = await query('SELECT id, login, full_name, role, active FROM users WHERE id = $1', [payload.sub]);
  const user = rows[0];
  if (!user || !user.active) return next(unauthorized('Пользователь отключён'));
  req.user = user;
  next();
}

export const requireRole = (...roles) => (req, _res, next) =>
  roles.includes(req.user.role) ? next() : next(forbidden());

// Managers are limited to their own records; admin and head see everything.
export const isScoped = (user) => user.role === 'manager';
export const canWrite = (user) => user.role === 'admin' || user.role === 'manager';
export const requireWrite = (req, _res, next) => (canWrite(req.user) ? next() : next(forbidden('Роль только для чтения')));
