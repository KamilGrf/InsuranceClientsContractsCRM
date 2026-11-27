import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db/index.js';
import { audit } from '../lib/audit.js';
import { id, page, validate } from '../lib/validate.js';
import { requireRole } from '../middleware/auth.js';
import { runDailyJob } from '../services/reminders.js';

export const notificationsRouter = Router();

const toDto = (n) => ({
  id: n.id,
  contractId: n.contract_id,
  contractNumber: n.contract_number,
  kind: n.kind,
  recipient: n.recipient,
  channel: n.channel,
  status: n.status,
  message: n.message,
  createdAt: n.created_at,
  readAt: n.read_at,
  error: n.error,
});

// Every user sees own in-app notices; admin can also list client notices via ?all=true.
notificationsRouter.get(
  '/',
  validate({ query: page.extend({ unread: z.enum(['true', 'false']).default('false'), all: z.enum(['true', 'false']).default('false') }) }),
  async (req, res) => {
    const q = req.valid.query;
    const showAll = q.all === 'true' && req.user.role === 'admin';
    const cond = [showAll ? 'TRUE' : `n.user_id = $1 AND n.channel = 'inapp'`];
    if (q.unread === 'true') cond.push('n.read_at IS NULL');
    const params = showAll ? [] : [req.user.id];
    const sql = `FROM notifications n JOIN contracts k ON k.id = n.contract_id WHERE ${cond.join(' AND ')}`;
    const total = (await query(`SELECT count(*) ${sql}`, params)).rows[0].count;
    const { rows } = await query(
      `SELECT n.*, k.number AS contract_number ${sql} ORDER BY n.created_at DESC, n.id DESC LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`,
      params,
    );
    const unread = (await query(`SELECT count(*) FROM notifications WHERE user_id = $1 AND channel = 'inapp' AND read_at IS NULL`, [req.user.id])).rows[0].count;
    res.json({ items: rows.map(toDto), total: Number(total), unread: Number(unread), page: q.page, pageSize: q.pageSize });
  },
);

notificationsRouter.post('/read-all', async (req, res) => {
  await query(`UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL`, [req.user.id]);
  res.status(204).end();
});

notificationsRouter.post('/:id/read', validate({ params: z.object({ id }) }), async (req, res) => {
  await query(`UPDATE notifications SET read_at = COALESCE(read_at, now()) WHERE id = $1 AND user_id = $2`, [req.valid.params.id, req.user.id]);
  res.status(204).end();
});

// Manual trigger of the daily job (expiry, reminders, delivery).
notificationsRouter.post('/run', requireRole('admin'), async (req, res) => {
  const result = await runDailyJob();
  await audit(query, req.user, 'run_reminders', 'notification', null, result);
  res.json(result);
});
