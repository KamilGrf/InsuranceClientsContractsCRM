import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db/index.js';
import { validate } from '../lib/validate.js';
import { isScoped, requireRole } from '../middleware/auth.js';
import { expireContracts } from '../services/reminders.js';

export const reportsRouter = Router();

// Renewal rate: contracts that ended in the last 90 days and have a successor contract.
const RENEWAL = `ended AS (
    SELECT k.id, k.manager_id,
           EXISTS (SELECT 1 FROM contracts n WHERE n.previous_contract_id = k.id) AS renewed
    FROM contracts k
    WHERE k.status IN ('active', 'expired') AND k.end_date BETWEEN CURRENT_DATE - 90 AND CURRENT_DATE
  )`;

reportsRouter.get('/summary', async (req, res) => {
  await expireContracts();
  const scoped = isScoped(req.user);
  const p = scoped ? [req.user.id] : [];
  const f = scoped ? 'AND manager_id = $1' : '';
  const byStatus = await query(`SELECT status, count(*) AS n, COALESCE(sum(premium), 0) AS premium FROM contracts WHERE TRUE ${f} GROUP BY status`, p);
  const status = Object.fromEntries(byStatus.rows.map((r) => [r.status, { count: Number(r.n), premium: r.premium }]));
  const clients = (await query(`SELECT count(*) FROM clients WHERE NOT archived ${f}`, p)).rows[0].count;
  const expiring = (await query(
    `SELECT count(*) FROM contracts WHERE status = 'active' AND end_date <= CURRENT_DATE + 30 ${f}`, p)).rows[0].count;
  const openInq = (await query(
    `SELECT count(*) FROM inquiries i WHERE i.status IN ('new', 'in_progress') ${scoped ? 'AND i.assignee_id = $1' : ''}`, p)).rows[0].count;
  const renewal = (await query(
    `WITH ${RENEWAL} SELECT count(*) AS total, count(*) FILTER (WHERE renewed) AS renewed FROM ended ${scoped ? 'WHERE manager_id = $1' : ''}`, p)).rows[0];
  const byType = await query(
    `SELECT t.name, count(*) AS n FROM contracts k JOIN insurance_types t ON t.id = k.insurance_type_id
     WHERE k.status = 'active' ${scoped ? 'AND k.manager_id = $1' : ''} GROUP BY t.name ORDER BY n DESC`, p);
  res.json({
    clients: Number(clients),
    contracts: status,
    activePremium: status.active?.premium ?? '0',
    expiringIn30Days: Number(expiring),
    openInquiries: Number(openInq),
    renewal: { ended90Days: Number(renewal.total), renewed: Number(renewal.renewed), rate: Number(renewal.total) ? Number(renewal.renewed) / Number(renewal.total) : null },
    activeByType: byType.rows.map((r) => ({ name: r.name, count: Number(r.n) })),
  });
});

reportsRouter.get('/managers', requireRole('admin', 'head'), async (_req, res) => {
  await expireContracts();
  const { rows } = await query(
    `WITH ${RENEWAL}
     SELECT u.id, u.full_name,
       (SELECT count(*) FROM clients c WHERE c.manager_id = u.id AND NOT c.archived) AS clients,
       (SELECT count(*) FROM contracts k WHERE k.manager_id = u.id AND k.status = 'active') AS active_contracts,
       (SELECT COALESCE(sum(premium), 0) FROM contracts k WHERE k.manager_id = u.id AND k.status = 'active') AS premium,
       (SELECT count(*) FROM contracts k WHERE k.manager_id = u.id AND k.status = 'active' AND k.end_date <= CURRENT_DATE + 30) AS expiring,
       (SELECT count(*) FROM inquiries i WHERE i.assignee_id = u.id AND i.status IN ('new', 'in_progress')) AS open_inquiries,
       (SELECT count(*) FROM ended e WHERE e.manager_id = u.id) AS ended,
       (SELECT count(*) FROM ended e WHERE e.manager_id = u.id AND e.renewed) AS renewed
     FROM users u WHERE u.role = 'manager' AND u.active ORDER BY u.full_name`,
  );
  res.json({
    items: rows.map((r) => ({
      managerId: r.id,
      fullName: r.full_name,
      clients: Number(r.clients),
      activeContracts: Number(r.active_contracts),
      activePremium: r.premium,
      expiringIn30Days: Number(r.expiring),
      openInquiries: Number(r.open_inquiries),
      ended90Days: Number(r.ended),
      renewed: Number(r.renewed),
      renewalRate: Number(r.ended) ? Number(r.renewed) / Number(r.ended) : null,
    })),
  });
});

const csvCell = (v) => {
  let s = v === null || v === undefined ? '' : String(v);
  // Neutralise spreadsheet formula injection.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replaceAll('"', '""')}"`;
};

reportsRouter.get(
  '/contracts.csv',
  validate({ query: z.object({ status: z.enum(['draft', 'active', 'expired', 'terminated']).optional() }) }),
  async (req, res) => {
    const params = [];
    const cond = [];
    if (isScoped(req.user)) { params.push(req.user.id); cond.push(`k.manager_id = $${params.length}`); }
    if (req.valid.query.status) { params.push(req.valid.query.status); cond.push(`k.status = $${params.length}`); }
    const { rows } = await query(
      `SELECT k.number, c.name AS client, t.name AS type, k.status, k.start_date, k.end_date, k.premium, k.sum_insured, u.full_name AS manager
       FROM contracts k JOIN clients c ON c.id = k.client_id JOIN insurance_types t ON t.id = k.insurance_type_id JOIN users u ON u.id = k.manager_id
       ${cond.length ? 'WHERE ' + cond.join(' AND ') : ''} ORDER BY k.end_date, k.id`,
      params,
    );
    const head = ['Номер', 'Клиент', 'Вид страхования', 'Статус', 'Начало', 'Окончание', 'Премия', 'Страховая сумма', 'Менеджер'];
    const lines = [head.map(csvCell).join(';')].concat(rows.map((r) => [r.number, r.client, r.type, r.status, r.start_date, r.end_date, r.premium, r.sum_insured, r.manager].map(csvCell).join(';')));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="contracts.csv"');
    res.send('﻿' + lines.join('\r\n'));
  },
);
