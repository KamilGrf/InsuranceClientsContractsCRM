import { Router } from 'express';
import { z } from 'zod';
import { query, tx } from '../db/index.js';
import { audit } from '../lib/audit.js';
import { badRequest, conflict } from '../lib/errors.js';
import { dateStr, id, money, page, validate } from '../lib/validate.js';
import { isScoped, requireWrite } from '../middleware/auth.js';
import { loadClient, loadContract, where } from '../services/access.js';

export const contractsRouter = Router();
export const paymentsRouter = Router();

const statusEnum = z.enum(['draft', 'active', 'expired', 'terminated']);
const paymentInput = z.object({ dueDate: dateStr, amount: z.coerce.number().positive().max(1e12) });

const insuredObject = z.record(z.string(), z.union([z.string().max(300), z.number(), z.boolean()]));

const contractBody = z.object({
  clientId: id,
  insuranceTypeId: id,
  number: z.string().trim().min(3).max(50).optional(),
  status: z.enum(['draft', 'active']).default('active'),
  startDate: dateStr,
  endDate: dateStr,
  premium: money,
  sumInsured: money,
  insuredObject: insuredObject.default({}),
  payments: z.array(paymentInput).max(60).default([]),
});

const toDto = (c) => ({
  id: c.id,
  number: c.number,
  clientId: c.client_id,
  clientName: c.client_name,
  insuranceTypeId: c.insurance_type_id,
  typeName: c.type_name,
  managerId: c.manager_id,
  managerName: c.manager_name,
  status: c.status,
  startDate: c.start_date,
  endDate: c.end_date,
  daysLeft: c.days_left !== undefined ? Number(c.days_left) : undefined,
  premium: c.premium,
  sumInsured: c.sum_insured,
  insuredObject: c.insured_object,
  previousContractId: c.previous_contract_id,
  terminatedAt: c.terminated_at,
  terminationReason: c.termination_reason,
});

const SELECT = `SELECT k.*, cl.name AS client_name, t.name AS type_name, u.full_name AS manager_name,
                       (k.end_date - CURRENT_DATE) AS days_left
                FROM contracts k
                JOIN clients cl ON cl.id = k.client_id
                JOIN insurance_types t ON t.id = k.insurance_type_id
                JOIN users u ON u.id = k.manager_id`;

async function nextNumber(db, typeId) {
  const code = (await db.query('SELECT code FROM insurance_types WHERE id = $1', [typeId])).rows[0]?.code;
  if (!code) throw badRequest('Неизвестный вид страхования');
  const seq = (await db.query(`SELECT nextval('contract_number_seq') AS n`)).rows[0].n;
  return `${code}-${new Date().getFullYear()}-${String(seq).padStart(6, '0')}`;
}

async function getFull(db, contractId) {
  const c = (await db.query(`${SELECT} WHERE k.id = $1`, [contractId])).rows[0];
  const payments = (await db.query('SELECT * FROM payments WHERE contract_id = $1 ORDER BY due_date, id', [contractId])).rows;
  return { ...toDto(c), payments: payments.map(paymentDto) };
}

const paymentDto = (p) => ({ id: p.id, contractId: p.contract_id, dueDate: p.due_date, amount: p.amount, paidAt: p.paid_at });

contractsRouter.get(
  '/',
  validate({
    query: page.extend({
      status: statusEnum.optional(),
      clientId: id.optional(),
      typeId: id.optional(),
      managerId: id.optional(),
      expiringDays: z.coerce.number().int().min(1).max(365).optional(),
      search: z.string().trim().max(100).optional(),
    }),
  }),
  async (req, res) => {
    const q = req.valid.query;
    const w = where();
    if (isScoped(req.user)) w.add('k.manager_id = ?', req.user.id);
    else if (q.managerId) w.add('k.manager_id = ?', q.managerId);
    if (q.status) w.add('k.status = ?', q.status);
    if (q.clientId) w.add('k.client_id = ?', q.clientId);
    if (q.typeId) w.add('k.insurance_type_id = ?', q.typeId);
    if (q.expiringDays) {
      w.add(`k.status = 'active'`);
      w.add('k.end_date <= CURRENT_DATE + ?::int', q.expiringDays);
    }
    if (q.search) {
      w.params.push(`%${q.search}%`);
      w.add(`(k.number ILIKE $${w.params.length} OR cl.name ILIKE $${w.params.length})`);
    }
    const base = `FROM contracts k JOIN clients cl ON cl.id = k.client_id ${w.sql()}`;
    const total = (await query(`SELECT count(*) ${base}`, w.params)).rows[0].count;
    const { rows } = await query(
      `${SELECT} ${w.sql()} ORDER BY k.end_date ASC, k.id LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`,
      w.params,
    );
    res.json({ items: rows.map(toDto), total: Number(total), page: q.page, pageSize: q.pageSize });
  },
);

contractsRouter.post('/', requireWrite, validate({ body: contractBody }), async (req, res) => {
  const b = req.valid.body;
  if (b.endDate <= b.startDate) throw badRequest('Дата окончания должна быть позже даты начала');
  const client = await loadClient(req.user, b.clientId);
  if (client.archived) throw conflict('Клиент в архиве');
  const created = await tx(async (db) => {
    const number = b.number ?? (await nextNumber(db, b.insuranceTypeId));
    const dup = await db.query('SELECT 1 FROM contracts WHERE number = $1', [number]);
    if (dup.rows[0]) throw conflict('Договор с таким номером уже существует');
    const { rows } = await db.query(
      `INSERT INTO contracts (number, client_id, insurance_type_id, manager_id, status, start_date, end_date, premium, sum_insured, insured_object)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [number, client.id, b.insuranceTypeId, client.manager_id, b.status, b.startDate, b.endDate, b.premium, b.sumInsured, JSON.stringify(b.insuredObject)],
    );
    for (const p of b.payments) {
      await db.query('INSERT INTO payments (contract_id, due_date, amount) VALUES ($1, $2, $3)', [rows[0].id, p.dueDate, p.amount]);
    }
    await audit(db, req.user, 'create', 'contract', rows[0].id, { number });
    return getFull(db, rows[0].id);
  });
  res.status(201).json(created);
});

contractsRouter.get('/:id', validate({ params: z.object({ id }) }), async (req, res) => {
  const c = await loadContract(req.user, req.valid.params.id);
  res.json(await getFull({ query }, c.id));
});

contractsRouter.patch(
  '/:id',
  requireWrite,
  validate({
    params: z.object({ id }),
    body: z.object({
      status: z.literal('active').optional(),
      startDate: dateStr.optional(),
      endDate: dateStr.optional(),
      premium: money.optional(),
      sumInsured: money.optional(),
      insuredObject: insuredObject.optional(),
    }),
  }),
  async (req, res) => {
    const c = await loadContract(req.user, req.valid.params.id);
    const b = req.valid.body;
    if (c.status === 'terminated' || c.status === 'expired') throw conflict('Завершённый договор нельзя изменить');
    if (b.status === 'active' && c.status !== 'draft') throw conflict('Активировать можно только черновик');
    const start = b.startDate ?? c.start_date;
    const end = b.endDate ?? c.end_date;
    if (end <= start) throw badRequest('Дата окончания должна быть позже даты начала');
    await query(
      `UPDATE contracts SET status = COALESCE($1, status), start_date = $2, end_date = $3,
              premium = COALESCE($4, premium), sum_insured = COALESCE($5, sum_insured),
              insured_object = COALESCE($6, insured_object), updated_at = now()
       WHERE id = $7`,
      [b.status ?? null, start, end, b.premium ?? null, b.sumInsured ?? null, b.insuredObject ? JSON.stringify(b.insuredObject) : null, c.id],
    );
    await audit(query, req.user, 'update', 'contract', c.id, { fields: Object.keys(b) });
    res.json(await getFull({ query }, c.id));
  },
);

contractsRouter.post(
  '/:id/terminate',
  requireWrite,
  validate({ params: z.object({ id }), body: z.object({ reason: z.string().trim().min(3).max(500), date: dateStr.optional() }) }),
  async (req, res) => {
    const c = await loadContract(req.user, req.valid.params.id);
    if (c.status !== 'active') throw conflict('Расторгнуть можно только действующий договор');
    const { reason, date } = req.valid.body;
    await query(
      `UPDATE contracts SET status = 'terminated', terminated_at = COALESCE($1::date, CURRENT_DATE), termination_reason = $2, updated_at = now() WHERE id = $3`,
      [date ?? null, reason, c.id],
    );
    await audit(query, req.user, 'terminate', 'contract', c.id, { reason });
    res.json(await getFull({ query }, c.id));
  },
);

// Renewal creates a new contract linked to the previous one.
contractsRouter.post(
  '/:id/renew',
  requireWrite,
  validate({
    params: z.object({ id }),
    body: z.object({ startDate: dateStr.optional(), endDate: dateStr, premium: money.optional(), sumInsured: money.optional() }),
  }),
  async (req, res) => {
    const old = await loadContract(req.user, req.valid.params.id);
    if (old.status !== 'active' && old.status !== 'expired') throw conflict('Продлить можно действующий или истёкший договор');
    const already = await query('SELECT id FROM contracts WHERE previous_contract_id = $1', [old.id]);
    if (already.rows[0]) throw conflict(`Договор уже продлён (id ${already.rows[0].id})`);
    const b = req.valid.body;
    const start = b.startDate ?? old.end_date;
    if (b.endDate <= start) throw badRequest('Дата окончания должна быть позже даты начала');
    const created = await tx(async (db) => {
      const number = await nextNumber(db, old.insurance_type_id);
      const { rows } = await db.query(
        `INSERT INTO contracts (number, client_id, insurance_type_id, manager_id, status, start_date, end_date, premium, sum_insured, insured_object, previous_contract_id)
         VALUES ($1, $2, $3, $4, 'active', $5, $6, $7, $8, $9, $10) RETURNING id`,
        [number, old.client_id, old.insurance_type_id, old.manager_id, start, b.endDate, b.premium ?? old.premium, b.sumInsured ?? old.sum_insured, JSON.stringify(old.insured_object), old.id],
      );
      await audit(db, req.user, 'renew', 'contract', rows[0].id, { from: old.number, number });
      return getFull(db, rows[0].id);
    });
    res.status(201).json(created);
  },
);

contractsRouter.get('/:id/payments', validate({ params: z.object({ id }) }), async (req, res) => {
  const c = await loadContract(req.user, req.valid.params.id);
  const { rows } = await query('SELECT * FROM payments WHERE contract_id = $1 ORDER BY due_date, id', [c.id]);
  res.json({ items: rows.map(paymentDto) });
});

contractsRouter.post('/:id/payments', requireWrite, validate({ params: z.object({ id }), body: paymentInput }), async (req, res) => {
  const c = await loadContract(req.user, req.valid.params.id);
  if (c.status !== 'active' && c.status !== 'draft') throw conflict('Платежи можно добавлять только к черновику и действующему договору');
  const { dueDate, amount } = req.valid.body;
  const { rows } = await query('INSERT INTO payments (contract_id, due_date, amount) VALUES ($1, $2, $3) RETURNING *', [c.id, dueDate, amount]);
  await audit(query, req.user, 'add_payment', 'contract', c.id, { dueDate, amount });
  res.status(201).json(paymentDto(rows[0]));
});

paymentsRouter.post(
  '/:id/pay',
  requireWrite,
  validate({ params: z.object({ id }), body: z.object({ paidAt: dateStr.optional() }) }),
  async (req, res) => {
    const p = (await query('SELECT * FROM payments WHERE id = $1', [req.valid.params.id])).rows[0];
    if (!p) throw badRequest('Платёж не найден');
    await loadContract(req.user, p.contract_id);
    if (p.paid_at) throw conflict('Платёж уже отмечен как оплаченный');
    const { rows } = await query('UPDATE payments SET paid_at = COALESCE($1::date, CURRENT_DATE) WHERE id = $2 RETURNING *', [req.valid.body.paidAt ?? null, p.id]);
    await audit(query, req.user, 'pay', 'contract', p.contract_id, { paymentId: p.id });
    res.json(paymentDto(rows[0]));
  },
);
