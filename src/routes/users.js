import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { query } from '../db/index.js';
import { audit } from '../lib/audit.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { id, validate } from '../lib/validate.js';
import { requireRole } from '../middleware/auth.js';

export const usersRouter = Router();

const roleEnum = z.enum(['admin', 'manager', 'head']);
const toDto = (u) => ({ id: u.id, login: u.login, fullName: u.full_name, role: u.role, active: u.active, createdAt: u.created_at });

// Active managers for assignee pickers; available to every signed-in role.
usersRouter.get('/managers', async (_req, res) => {
  const { rows } = await query(`SELECT id, full_name FROM users WHERE active AND role = 'manager' ORDER BY full_name`);
  res.json({ items: rows.map((r) => ({ id: r.id, fullName: r.full_name })) });
});

usersRouter.use(requireRole('admin'));

usersRouter.get('/', async (_req, res) => {
  const { rows } = await query('SELECT * FROM users ORDER BY id');
  res.json({ items: rows.map(toDto) });
});

usersRouter.post(
  '/',
  validate({
    body: z.object({
      login: z.string().min(3).max(50).regex(/^[a-zA-Z0-9._-]+$/, 'Только латиница, цифры, . _ -'),
      fullName: z.string().min(2).max(200),
      role: roleEnum,
      password: z.string().min(8).max(200),
    }),
  }),
  async (req, res) => {
    const b = req.valid.body;
    const exists = await query('SELECT 1 FROM users WHERE login = $1', [b.login]);
    if (exists.rows[0]) throw conflict('Пользователь с таким логином уже существует');
    const { rows } = await query(
      'INSERT INTO users (login, full_name, role, password_hash) VALUES ($1, $2, $3, $4) RETURNING *',
      [b.login, b.fullName, b.role, await bcrypt.hash(b.password, 10)],
    );
    await audit(query, req.user, 'create', 'user', rows[0].id, { login: b.login, role: b.role });
    res.status(201).json(toDto(rows[0]));
  },
);

usersRouter.patch(
  '/:id',
  validate({
    params: z.object({ id }),
    body: z.object({
      fullName: z.string().min(2).max(200).optional(),
      role: roleEnum.optional(),
      active: z.boolean().optional(),
      password: z.string().min(8).max(200).optional(),
    }),
  }),
  async (req, res) => {
    const target = (await query('SELECT * FROM users WHERE id = $1', [req.valid.params.id])).rows[0];
    if (!target) throw notFound('Пользователь не найден');
    const b = req.valid.body;
    if (target.id === req.user.id && (b.active === false || (b.role && b.role !== 'admin'))) {
      throw badRequest('Нельзя отключить или понизить собственную учётную запись');
    }
    const { rows } = await query(
      `UPDATE users SET full_name = COALESCE($1, full_name), role = COALESCE($2, role),
              active = COALESCE($3, active), password_hash = COALESCE($4, password_hash)
       WHERE id = $5 RETURNING *`,
      [b.fullName ?? null, b.role ?? null, b.active ?? null, b.password ? await bcrypt.hash(b.password, 10) : null, target.id],
    );
    await audit(query, req.user, 'update', 'user', target.id, { fields: Object.keys(b).filter((k) => k !== 'password'), passwordChanged: Boolean(b.password) });
    res.json(toDto(rows[0]));
  },
);
