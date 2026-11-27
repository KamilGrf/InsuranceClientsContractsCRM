import bcrypt from 'bcryptjs';
import request from 'supertest';
import { createApp } from '../src/app.js';
import * as db from '../src/db/index.js';
import { migrate } from '../src/db/migrate.js';

export const PASSWORD = 'Test#12345';

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const dayOffset = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); };

// Fresh in-memory PostgreSQL per test file, with one user per role plus a second manager.
export async function setup() {
  await db.init({ dataDir: 'memory://' });
  await migrate();
  const hash = await bcrypt.hash(PASSWORD, 4);
  const users = {};
  for (const [login, role] of [['admin', 'admin'], ['head', 'head'], ['m1', 'manager'], ['m2', 'manager']]) {
    const r = await db.query('INSERT INTO users (login, full_name, role, password_hash) VALUES ($1, $2, $3, $4) RETURNING id', [login, `User ${login}`, role, hash]);
    users[login] = { id: r.rows[0].id };
  }
  const app = createApp();
  const api = request(app);
  for (const login of Object.keys(users)) {
    const res = await api.post('/api/auth/login').send({ login, password: PASSWORD });
    users[login].token = res.body.token;
  }
  const as = (login) => ({
    get: (url) => api.get(url).set('Authorization', `Bearer ${users[login].token}`),
    post: (url, body) => api.post(url).set('Authorization', `Bearer ${users[login].token}`).send(body),
    patch: (url, body) => api.patch(url).set('Authorization', `Bearer ${users[login].token}`).send(body),
    delete: (url) => api.delete(url).set('Authorization', `Bearer ${users[login].token}`),
  });
  return { api, as, users, close: () => db.close() };
}

export const person = (over = {}) => ({ type: 'person', name: 'Иванов Иван', phone: '+7 900 000-00-00', email: `p${Math.random().toString(36).slice(2)}@example.com`, consentPd: true, ...over });

export async function makeClient(as, login, over = {}) {
  const res = await as(login).post('/api/clients', person(over));
  if (res.status !== 201) throw new Error(`client create failed: ${JSON.stringify(res.body)}`);
  return res.body;
}

export async function makeContract(as, login, clientId, over = {}) {
  const res = await as(login).post('/api/contracts', {
    clientId, insuranceTypeId: 1, startDate: dayOffset(-300), endDate: dayOffset(60), premium: 10000, sumInsured: 500000, ...over,
  });
  if (res.status !== 201) throw new Error(`contract create failed: ${JSON.stringify(res.body)}`);
  return res.body;
}
