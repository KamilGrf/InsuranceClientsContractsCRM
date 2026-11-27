import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db/index.js';
import { audit } from '../lib/audit.js';
import { badRequest, conflict } from '../lib/errors.js';
import { dateStr, id, page, validate } from '../lib/validate.js';
import { isScoped, requireWrite } from '../middleware/auth.js';
import { assertActiveManager, loadClient, where } from '../services/access.js';

export const clientsRouter = Router();

const phone = z.string().regex(/^[+0-9()\s-]{5,20}$/, 'Некорректный телефон');
const inn = z.string().regex(/^(\d{10}|\d{12})$/, 'ИНН: 10 или 12 цифр');

const clientBody = z.object({
  type: z.enum(['person', 'company']),
  name: z.string().trim().min(2).max(300),
  birthDate: dateStr.optional(),
  inn: inn.optional(),
  phone: phone.optional(),
  email: z.email().max(200).optional(),
  address: z.string().max(500).optional(),
  notes: z.string().max(2000).optional(),
  consentPd: z.boolean().optional(),
  managerId: id.optional(),
});

const toDto = (c) => ({
  id: c.id,
  type: c.type,
  name: c.name,
  birthDate: c.birth_date,
  inn: c.inn,
  phone: c.phone,
  email: c.email,
  address: c.address,
  notes: c.notes,
  consentPdAt: c.consent_pd_at,
  managerId: c.manager_id,
  managerName: c.manager_name,
  archived: c.archived,
  activeContracts: c.active_contracts !== undefined ? Number(c.active_contracts) : undefined,
  createdAt: c.created_at,
});

clientsRouter.get(
  '/',
  validate({
    query: page.extend({
      search: z.string().trim().max(100).optional(),
      managerId: id.optional(),
      archived: z.enum(['true', 'false']).default('false'),
    }),
  }),
  async (req, res) => {
    const { search, managerId, archived, page: pg, pageSize } = req.valid.query;
    const w = where();
    w.add('c.archived = ?', archived === 'true');
    if (isScoped(req.user)) w.add('c.manager_id = ?', req.user.id);
    else if (managerId) w.add('c.manager_id = ?', managerId);
    if (search) {
      w.params.push(`%${search}%`, search);
      const like = w.params.length - 1;
      const exact = w.params.length;
      w.add(`(c.name ILIKE $${like} OR c.phone ILIKE $${like} OR c.email ILIKE $${like} OR c.inn = $${exact})`);
    }
    const total = (await query(`SELECT count(*) FROM clients c ${w.sql()}`, w.params)).rows[0].count;
    const { rows } = await query(
      `SELECT c.*, u.full_name AS manager_name,
              (SELECT count(*) FROM contracts k WHERE k.client_id = c.id AND k.status = 'active') AS active_contracts
       FROM clients c JOIN users u ON u.id = c.manager_id ${w.sql()}
       ORDER BY lower(c.name), c.id LIMIT ${pageSize} OFFSET ${(pg - 1) * pageSize}`,
      w.params,
    );
    res.json({ items: rows.map(toDto), total: Number(total), page: pg, pageSize });
  },
);

clientsRouter.post('/', requireWrite, validate({ body: clientBody }), async (req, res) => {
  const b = req.valid.body;
  if (b.type === 'company' && !b.inn) throw badRequest('Для юридического лица ИНН обязателен');
  if (b.type === 'person' && !b.consentPd) throw badRequest('Нужно согласие клиента на обработку персональных данных');
  const managerId = isScoped(req.user) ? req.user.id : b.managerId ?? req.user.id;
  await assertActiveManager(managerId);

  const dup = await query(
    `SELECT id, name FROM clients WHERE NOT archived AND (($1::text IS NOT NULL AND inn = $1) OR ($2::text IS NOT NULL AND lower(email) = lower($2)))`,
    [b.inn ?? null, b.email ?? null],
  );
  if (dup.rows[0]) throw conflict(`Похожий клиент уже есть: «${dup.rows[0].name}» (id ${dup.rows[0].id})`);

  const { rows } = await query(
    `INSERT INTO clients (type, name, birth_date, inn, phone, email, address, notes, consent_pd_at, manager_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
    [b.type, b.name, b.birthDate ?? null, b.inn ?? null, b.phone ?? null, b.email ?? null, b.address ?? null, b.notes ?? null, b.consentPd ? new Date().toISOString() : null, managerId],
  );
  await audit(query, req.user, 'create', 'client', rows[0].id, { name: b.name });
  res.status(201).json(toDto(rows[0]));
});

clientsRouter.get('/:id', validate({ params: z.object({ id }) }), async (req, res) => {
  const client = await loadClient(req.user, req.valid.params.id);
  const manager = (await query('SELECT full_name FROM users WHERE id = $1', [client.manager_id])).rows[0];
  const contracts = await query(
    `SELECT k.id, k.number, k.status, k.start_date, k.end_date, k.premium, t.name AS type_name,
            (k.end_date - CURRENT_DATE) AS days_left
     FROM contracts k JOIN insurance_types t ON t.id = k.insurance_type_id
     WHERE k.client_id = $1 ORDER BY k.end_date DESC`,
    [client.id],
  );
  const inquiries = await query(
    `SELECT id, type, status, subject, created_at FROM inquiries WHERE client_id = $1 ORDER BY created_at DESC LIMIT 50`,
    [client.id],
  );
  res.json({
    ...toDto({ ...client, manager_name: manager.full_name }),
    contracts: contracts.rows.map((r) => ({
      id: r.id, number: r.number, status: r.status, startDate: r.start_date, endDate: r.end_date,
      premium: r.premium, typeName: r.type_name, daysLeft: Number(r.days_left),
    })),
    inquiries: inquiries.rows.map((r) => ({ id: r.id, type: r.type, status: r.status, subject: r.subject, createdAt: r.created_at })),
  });
});

clientsRouter.patch('/:id', requireWrite, validate({ params: z.object({ id }), body: clientBody.partial().omit({ type: true }) }), async (req, res) => {
  const client = await loadClient(req.user, req.valid.params.id);
  const b = req.valid.body;
  if (client.archived) throw conflict('Клиент в архиве');
  if (b.managerId !== undefined) {
    if (isScoped(req.user)) throw badRequest('Менеджер не может передавать клиента другому менеджеру');
    await assertActiveManager(b.managerId);
  }
  if (client.type === 'company' && b.inn === undefined && !client.inn) throw badRequest('Для юридического лица ИНН обязателен');
  const consent = b.consentPd && !client.consent_pd_at ? new Date().toISOString() : null;
  const { rows } = await query(
    `UPDATE clients SET name = COALESCE($1, name), birth_date = COALESCE($2, birth_date), inn = COALESCE($3, inn),
            phone = COALESCE($4, phone), email = COALESCE($5, email), address = COALESCE($6, address),
            notes = COALESCE($7, notes), manager_id = COALESCE($8, manager_id),
            consent_pd_at = COALESCE($9, consent_pd_at), updated_at = now()
     WHERE id = $10 RETURNING *`,
    [b.name ?? null, b.birthDate ?? null, b.inn ?? null, b.phone ?? null, b.email ?? null, b.address ?? null, b.notes ?? null, b.managerId ?? null, consent, client.id],
  );
  if (b.managerId !== undefined && b.managerId !== client.manager_id) {
    // Keep contracts and open inquiries with the new responsible manager.
    await query(`UPDATE contracts SET manager_id = $1 WHERE client_id = $2 AND status IN ('draft', 'active')`, [b.managerId, client.id]);
    await query(`UPDATE inquiries SET assignee_id = $1 WHERE client_id = $2 AND status IN ('new', 'in_progress')`, [b.managerId, client.id]);
  }
  await audit(query, req.user, 'update', 'client', client.id, { fields: Object.keys(b) });
  res.json(toDto(rows[0]));
});

// Clients are never deleted: archiving keeps contract history intact.
clientsRouter.delete('/:id', requireWrite, validate({ params: z.object({ id }) }), async (req, res) => {
  const client = await loadClient(req.user, req.valid.params.id);
  const active = (await query(`SELECT count(*) FROM contracts WHERE client_id = $1 AND status = 'active'`, [client.id])).rows[0].count;
  if (Number(active) > 0) throw conflict('Нельзя архивировать клиента с действующими договорами');
  await query('UPDATE clients SET archived = TRUE, updated_at = now() WHERE id = $1', [client.id]);
  await audit(query, req.user, 'archive', 'client', client.id);
  res.status(204).end();
});
