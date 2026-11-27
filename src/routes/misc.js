import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db/index.js';
import { audit } from '../lib/audit.js';
import { conflict } from '../lib/errors.js';
import { id, page, validate } from '../lib/validate.js';
import { requireRole } from '../middleware/auth.js';

export const typesRouter = Router();
export const auditRouter = Router();

const toType = (t) => ({ id: t.id, code: t.code, name: t.name, active: t.active });

typesRouter.get('/', async (_req, res) => {
  const { rows } = await query('SELECT * FROM insurance_types ORDER BY name');
  res.json({ items: rows.map(toType) });
});

typesRouter.post(
  '/',
  requireRole('admin'),
  validate({ body: z.object({ code: z.string().regex(/^[A-Z0-9_]{2,20}$/, 'Код: A-Z, 0-9, _'), name: z.string().trim().min(2).max(100) }) }),
  async (req, res) => {
    const { code, name } = req.valid.body;
    if ((await query('SELECT 1 FROM insurance_types WHERE code = $1', [code])).rows[0]) throw conflict('Вид страхования с таким кодом уже есть');
    const { rows } = await query('INSERT INTO insurance_types (code, name) VALUES ($1, $2) RETURNING *', [code, name]);
    await audit(query, req.user, 'create', 'insurance_type', rows[0].id, { code });
    res.status(201).json(toType(rows[0]));
  },
);

typesRouter.patch(
  '/:id',
  requireRole('admin'),
  validate({ params: z.object({ id }), body: z.object({ name: z.string().trim().min(2).max(100).optional(), active: z.boolean().optional() }) }),
  async (req, res) => {
    const { rows } = await query(
      'UPDATE insurance_types SET name = COALESCE($1, name), active = COALESCE($2, active) WHERE id = $3 RETURNING *',
      [req.valid.body.name ?? null, req.valid.body.active ?? null, req.valid.params.id],
    );
    if (!rows[0]) return res.status(404).json({ error: 'Не найдено' });
    await audit(query, req.user, 'update', 'insurance_type', rows[0].id, req.valid.body);
    res.json(toType(rows[0]));
  },
);

auditRouter.get(
  '/',
  requireRole('admin'),
  validate({ query: page.extend({ entity: z.string().max(40).optional(), entityId: id.optional() }) }),
  async (req, res) => {
    const q = req.valid.query;
    const params = [];
    const cond = [];
    if (q.entity) { params.push(q.entity); cond.push(`a.entity = $${params.length}`); }
    if (q.entityId) { params.push(q.entityId); cond.push(`a.entity_id = $${params.length}`); }
    const where = cond.length ? `WHERE ${cond.join(' AND ')}` : '';
    const total = (await query(`SELECT count(*) FROM audit_log a ${where}`, params)).rows[0].count;
    const { rows } = await query(
      `SELECT a.*, u.login FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ${where}
       ORDER BY a.id DESC LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`,
      params,
    );
    res.json({
      items: rows.map((r) => ({ id: Number(r.id), login: r.login, action: r.action, entity: r.entity, entityId: r.entity_id, details: r.details, createdAt: r.created_at })),
      total: Number(total),
      page: q.page,
      pageSize: q.pageSize,
    });
  },
);
