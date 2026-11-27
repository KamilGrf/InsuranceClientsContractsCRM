import { Router } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { config } from '../config.js';
import { query } from '../db/index.js';
import { audit } from '../lib/audit.js';
import { badRequest, unauthorized } from '../lib/errors.js';
import { validate } from '../lib/validate.js';
import { authenticate, signToken } from '../middleware/auth.js';

export const authRouter = Router();

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => config.env === 'test',
  message: { error: 'Слишком много попыток входа, повторите позже' },
});

// Used to keep response time similar for unknown logins.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

const publicUser = (u) => ({ id: u.id, login: u.login, fullName: u.full_name, role: u.role });

authRouter.post(
  '/login',
  limiter,
  validate({ body: z.object({ login: z.string().min(1).max(100), password: z.string().min(1).max(200) }) }),
  async (req, res) => {
    const { login, password } = req.valid.body;
    const { rows } = await query('SELECT * FROM users WHERE login = $1', [login]);
    const user = rows[0];
    const ok = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);
    if (!user || !user.active || !ok) {
      await audit(query, null, 'login_failed', 'user', user?.id ?? null, { login });
      throw unauthorized('Неверный логин или пароль');
    }
    await audit(query, user, 'login', 'user', user.id);
    res.json({ token: signToken(user), user: publicUser(user) });
  },
);

authRouter.get('/me', authenticate, (req, res) => res.json({ user: publicUser(req.user) }));

authRouter.post(
  '/change-password',
  authenticate,
  validate({ body: z.object({ oldPassword: z.string().min(1), newPassword: z.string().min(8).max(200) }) }),
  async (req, res) => {
    const { oldPassword, newPassword } = req.valid.body;
    const { rows } = await query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
    if (!(await bcrypt.compare(oldPassword, rows[0].password_hash))) throw badRequest('Старый пароль указан неверно');
    await query('UPDATE users SET password_hash = $1 WHERE id = $2', [await bcrypt.hash(newPassword, 10), req.user.id]);
    await audit(query, req.user, 'change_password', 'user', req.user.id);
    res.status(204).end();
  },
);
