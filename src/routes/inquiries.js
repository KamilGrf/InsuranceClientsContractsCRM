import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db/index.js';
import { audit } from '../lib/audit.js';
import { badRequest, conflict } from '../lib/errors.js';
import { id, page, validate } from '../lib/validate.js';
import { isScoped, requireWrite } from '../middleware/auth.js';
import { assertActiveManager, loadClient, loadContract, loadInquiry, where } from '../services/access.js';

export const inquiriesRouter = Router();

const typeEnum = z.enum(['question', 'renewal', 'claim', 'complaint']);
const statusEnum = z.enum(['new', 'in_progress', 'resolved', 'rejected']);

// Allowed status transitions; closed inquiries can be reopened.
const NEXT = {
  new: ['in_progress', 'resolved', 'rejected'],
  in_progress: ['resolved', 'rejected'],
  resolved: ['in_progress'],
  rejected: ['in_progress'],
};

const toDto = (i) => ({
  id: i.id,
  clientId: i.client_id,
  clientName: i.client_name,
  contractId: i.contract_id,
  contractNumber: i.contract_number,
  type: i.type,
  status: i.status,
  subject: i.subject,
  description: i.description,
  assigneeId: i.assignee_id,
  assigneeName: i.assignee_name,
  createdAt: i.created_at,
  closedAt: i.closed_at,
});

const SELECT = `SELECT i.*, c.name AS client_name, k.number AS contract_number, u.full_name AS assignee_name
                FROM inquiries i
                JOIN clients c ON c.id = i.client_id
                JOIN users u ON u.id = i.assignee_id
                LEFT JOIN contracts k ON k.id = i.contract_id`;

inquiriesRouter.get(
  '/',
  validate({
    query: page.extend({
      status: statusEnum.optional(),
      type: typeEnum.optional(),
      clientId: id.optional(),
      assigneeId: id.optional(),
    }),
  }),
  async (req, res) => {
    const q = req.valid.query;
    const w = where();
    if (isScoped(req.user)) {
      w.params.push(req.user.id);
      w.add(`(i.assignee_id = $${w.params.length} OR c.manager_id = $${w.params.length})`);
    } else if (q.assigneeId) w.add('i.assignee_id = ?', q.assigneeId);
    if (q.status) w.add('i.status = ?', q.status);
    if (q.type) w.add('i.type = ?', q.type);
    if (q.clientId) w.add('i.client_id = ?', q.clientId);
    const total = (await query(`SELECT count(*) FROM inquiries i JOIN clients c ON c.id = i.client_id ${w.sql()}`, w.params)).rows[0].count;
    const { rows } = await query(
      `${SELECT} ${w.sql()} ORDER BY (i.status IN ('new', 'in_progress')) DESC, i.created_at DESC LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`,
      w.params,
    );
    res.json({ items: rows.map(toDto), total: Number(total), page: q.page, pageSize: q.pageSize });
  },
);

inquiriesRouter.post(
  '/',
  requireWrite,
  validate({
    body: z.object({
      clientId: id,
      contractId: id.optional(),
      type: typeEnum,
      subject: z.string().trim().min(3).max(200),
      description: z.string().max(4000).optional(),
      assigneeId: id.optional(),
    }),
  }),
  async (req, res) => {
    const b = req.valid.body;
    const client = await loadClient(req.user, b.clientId);
    if (b.contractId) {
      const contract = await loadContract(req.user, b.contractId);
      if (contract.client_id !== client.id) throw badRequest('Договор принадлежит другому клиенту');
    }
    let assignee = client.manager_id;
    if (b.assigneeId && !isScoped(req.user)) {
      await assertActiveManager(b.assigneeId);
      assignee = b.assigneeId;
    }
    const { rows } = await query(
      `INSERT INTO inquiries (client_id, contract_id, type, subject, description, assignee_id, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [client.id, b.contractId ?? null, b.type, b.subject, b.description ?? null, assignee, req.user.id],
    );
    await audit(query, req.user, 'create', 'inquiry', rows[0].id, { type: b.type });
    const full = (await query(`${SELECT} WHERE i.id = $1`, [rows[0].id])).rows[0];
    res.status(201).json(toDto(full));
  },
);

inquiriesRouter.get('/:id', validate({ params: z.object({ id }) }), async (req, res) => {
  const base = await loadInquiry(req.user, req.valid.params.id);
  const full = (await query(`${SELECT} WHERE i.id = $1`, [base.id])).rows[0];
  const comments = await query(
    `SELECT m.id, m.body, m.created_at, u.full_name AS author_name
     FROM inquiry_comments m JOIN users u ON u.id = m.author_id WHERE m.inquiry_id = $1 ORDER BY m.id`,
    [base.id],
  );
  res.json({
    ...toDto(full),
    comments: comments.rows.map((c) => ({ id: c.id, body: c.body, createdAt: c.created_at, authorName: c.author_name })),
  });
});

inquiriesRouter.patch(
  '/:id',
  requireWrite,
  validate({
    params: z.object({ id }),
    body: z.object({
      status: statusEnum.optional(),
      assigneeId: id.optional(),
      subject: z.string().trim().min(3).max(200).optional(),
      description: z.string().max(4000).optional(),
    }),
  }),
  async (req, res) => {
    const inq = await loadInquiry(req.user, req.valid.params.id);
    const b = req.valid.body;
    if (b.status && b.status !== inq.status && !NEXT[inq.status].includes(b.status)) {
      throw conflict(`Переход «${inq.status}» → «${b.status}» недопустим`);
    }
    if (b.assigneeId !== undefined) {
      if (isScoped(req.user)) throw badRequest('Менеджер не может переназначать обращения');
      await assertActiveManager(b.assigneeId);
    }
    const closing = b.status === 'resolved' || b.status === 'rejected';
    await query(
      `UPDATE inquiries SET status = COALESCE($1, status), assignee_id = COALESCE($2, assignee_id),
              subject = COALESCE($3, subject), description = COALESCE($4, description),
              closed_at = CASE WHEN $5::boolean THEN now() WHEN $1::text IS NOT NULL THEN NULL ELSE closed_at END
       WHERE id = $6`,
      [b.status ?? null, b.assigneeId ?? null, b.subject ?? null, b.description ?? null, closing, inq.id],
    );
    await audit(query, req.user, 'update', 'inquiry', inq.id, { fields: Object.keys(b), status: b.status });
    const full = (await query(`${SELECT} WHERE i.id = $1`, [inq.id])).rows[0];
    res.json(toDto(full));
  },
);

inquiriesRouter.post(
  '/:id/comments',
  requireWrite,
  validate({ params: z.object({ id }), body: z.object({ body: z.string().trim().min(1).max(2000) }) }),
  async (req, res) => {
    const inq = await loadInquiry(req.user, req.valid.params.id);
    const { rows } = await query('INSERT INTO inquiry_comments (inquiry_id, author_id, body) VALUES ($1, $2, $3) RETURNING id, created_at', [
      inq.id,
      req.user.id,
      req.valid.body.body,
    ]);
    res.status(201).json({ id: rows[0].id, body: req.valid.body.body, createdAt: rows[0].created_at, authorName: req.user.full_name });
  },
);
