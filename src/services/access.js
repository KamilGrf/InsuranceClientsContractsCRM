import { query } from '../db/index.js';
import { forbidden, notFound } from '../lib/errors.js';
import { isScoped } from '../middleware/auth.js';

// Returns the client or throws 404; out-of-scope records look non-existent to managers.
export async function loadClient(user, clientId, db = { query }) {
  const { rows } = await db.query('SELECT * FROM clients WHERE id = $1', [clientId]);
  const client = rows[0];
  if (!client || (isScoped(user) && client.manager_id !== user.id)) throw notFound('Клиент не найден');
  return client;
}

export async function loadContract(user, contractId, db = { query }) {
  const { rows } = await db.query('SELECT * FROM contracts WHERE id = $1', [contractId]);
  const contract = rows[0];
  if (!contract || (isScoped(user) && contract.manager_id !== user.id)) throw notFound('Договор не найден');
  return contract;
}

export async function loadInquiry(user, inquiryId, db = { query }) {
  const { rows } = await db.query(
    `SELECT i.*, c.manager_id AS client_manager_id FROM inquiries i JOIN clients c ON c.id = i.client_id WHERE i.id = $1`,
    [inquiryId],
  );
  const inquiry = rows[0];
  if (!inquiry || (isScoped(user) && inquiry.assignee_id !== user.id && inquiry.client_manager_id !== user.id)) {
    throw notFound('Обращение не найдено');
  }
  return inquiry;
}

export async function assertActiveManager(managerId) {
  const { rows } = await query(`SELECT id FROM users WHERE id = $1 AND active AND role = 'manager'`, [managerId]);
  if (!rows[0]) throw forbidden('Ответственный должен быть активным менеджером');
}

// Small helper for building WHERE clauses with positional params.
export function where() {
  const parts = [];
  const params = [];
  return {
    add(sql, value) {
      if (value === undefined) parts.push(sql);
      else {
        params.push(value);
        parts.push(sql.replace('?', `$${params.length}`));
      }
    },
    sql: () => (parts.length ? `WHERE ${parts.join(' AND ')}` : ''),
    params,
  };
}
