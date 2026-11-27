// Demo data for development and the thesis demonstration. Re-runnable: exits if users already exist.
import bcrypt from 'bcryptjs';
import * as db from '../src/db/index.js';
import { migrate } from '../src/db/migrate.js';
import { generateReminders } from '../src/services/reminders.js';

// Demo accounts (local use only). Change or remove before any real deployment.
export const DEMO_USERS = [
  { login: 'admin', fullName: 'Администратор системы', role: 'admin', password: 'Admin#2026demo' },
  { login: 'head', fullName: 'Петров Сергей Иванович', role: 'head', password: 'Head#2026demo' },
  { login: 'manager1', fullName: 'Иванова Мария Сергеевна', role: 'manager', password: 'Manager1#2026demo' },
  { login: 'manager2', fullName: 'Сидоров Алексей Павлович', role: 'manager', password: 'Manager2#2026demo' },
];

const SURNAMES = ['Ахмадуллин', 'Белова', 'Васильев', 'Гайнутдинова', 'Дмитриев', 'Егорова', 'Закиров', 'Ильина', 'Кузнецов', 'Лукина', 'Мухаметшин', 'Назарова', 'Орлов', 'Платонова', 'Рахимов', 'Смирнова', 'Тимофеев', 'Фаизова', 'Хабибуллин', 'Шарипова'];
const NAMES = ['Айрат', 'Елена', 'Дмитрий', 'Ильсия', 'Андрей', 'Ольга', 'Рустам', 'Наталья', 'Сергей', 'Алсу'];
const COMPANIES = ['ООО «Казанский логистический центр»', 'ООО «ТатСтройСервис»', 'АО «Волга-Маркет»', 'ООО «Идель-Тех»', 'ИП Хасанов Р. Р.'];
const MAKES = ['Lada Vesta', 'Kia Rio', 'Hyundai Solaris', 'Toyota Camry', 'Skoda Octavia', 'Volkswagen Polo'];

const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (days) => { const d = new Date(); d.setDate(d.getDate() + days); return d; };
const pick = (arr, i) => arr[i % arr.length];

await db.init();
await migrate();
if (Number((await db.query('SELECT count(*) FROM users')).rows[0].count) > 0) {
  console.log('Users already exist: seed skipped');
  await db.close();
  process.exit(0);
}

const ids = {};
for (const u of DEMO_USERS) {
  const r = await db.query('INSERT INTO users (login, full_name, role, password_hash) VALUES ($1, $2, $3, $4) RETURNING id', [u.login, u.fullName, u.role, await bcrypt.hash(u.password, 10)]);
  ids[u.login] = r.rows[0].id;
}
const types = (await db.query('SELECT id, code FROM insurance_types')).rows;
const managers = [ids.manager1, ids.manager2];

let year = new Date().getFullYear();
let seq = 0;
const clientIds = [];
for (let i = 0; i < 24; i++) {
  const company = i % 6 === 5;
  const name = company ? pick(COMPANIES, Math.floor(i / 6)) : `${pick(SURNAMES, i)} ${pick(NAMES, i * 3)}`;
  const r = await db.query(
    `INSERT INTO clients (type, name, birth_date, inn, phone, email, address, consent_pd_at, manager_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [
      company ? 'company' : 'person',
      name,
      company ? null : `19${70 + (i % 30)}-${pad(1 + (i % 12))}-${pad(1 + (i % 28))}`,
      company ? `16${String(10000000 + i * 137).slice(0, 8)}` : null,
      `+7 9${pad(10 + i)} ${pad(100 + i).slice(-3)}-${pad(10 + i)}-${pad(20 + i)}`,
      `client${i + 1}@example.com`,
      'г. Казань',
      company ? null : new Date().toISOString(),
      pick(managers, i),
    ],
  );
  clientIds.push({ id: r.rows[0].id, manager: pick(managers, i) });
}

// Contracts spread across the timeline so that expiry lists and reports have content.
const offsets = [-400, -300, -200, -120, -60, -20, 3, 6, 12, 20, 28, 45, 90, 150, 220, 300];
for (let i = 0; i < 48; i++) {
  const client = clientIds[i % clientIds.length];
  const type = pick(types, i);
  const end = addDays(pick(offsets, i));
  const start = new Date(end); start.setFullYear(start.getFullYear() - 1);
  const expired = end < new Date();
  const terminated = i % 17 === 0 && !expired;
  const number = `${type.code}-${year}-${String(++seq).padStart(6, '0')}`;
  const object = type.code === 'OSAGO' || type.code === 'KASKO' ? { make: pick(MAKES, i), plate: `А${100 + i}ВС16`, vin: `XTA2190${String(10000 + i)}` } : { description: 'Описание объекта страхования' };
  const r = await db.query(
    `INSERT INTO contracts (number, client_id, insurance_type_id, manager_id, status, start_date, end_date, premium, sum_insured, insured_object, terminated_at, termination_reason)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
    [number, client.id, type.id, client.manager, terminated ? 'terminated' : expired ? 'expired' : 'active', iso(start), iso(end), 5000 + i * 730, 400000 + i * 25000, JSON.stringify(object), terminated ? iso(addDays(-5)) : null, terminated ? 'По заявлению клиента' : null],
  );
  if (i % 3 === 0) await db.query('INSERT INTO payments (contract_id, due_date, amount, paid_at) VALUES ($1, $2, $3, $4)', [r.rows[0].id, iso(start), 2500 + i * 365, iso(start)]);
}
await db.query(`SELECT setval('contract_number_seq', $1)`, [seq]);

// A few renewals of recently ended contracts so that the renewal-rate report has data.
await db.query(
  `INSERT INTO contracts (number, client_id, insurance_type_id, manager_id, status, start_date, end_date, premium, sum_insured, insured_object, previous_contract_id)
   SELECT t.code || '-' || to_char(CURRENT_DATE, 'YYYY') || '-' || lpad(nextval('contract_number_seq')::text, 6, '0'),
          k.client_id, k.insurance_type_id, k.manager_id, 'active', k.end_date, k.end_date + 365, k.premium, k.sum_insured, k.insured_object, k.id
   FROM contracts k JOIN insurance_types t ON t.id = k.insurance_type_id
   WHERE k.status = 'expired' AND k.end_date >= CURRENT_DATE - 90 ORDER BY k.id LIMIT 3`,
);

const kinds = [['question', 'Вопрос по условиям полиса'], ['renewal', 'Хочу продлить договор'], ['claim', 'Заявление о страховом случае'], ['complaint', 'Жалоба на обслуживание']];
for (let i = 0; i < 10; i++) {
  const c = clientIds[i];
  const [type, subject] = pick(kinds, i);
  await db.query(
    `INSERT INTO inquiries (client_id, type, status, subject, description, assignee_id, created_by) VALUES ($1, $2, $3, $4, 'Демонстрационное обращение', $5, $5)`,
    [c.id, type, pick(['new', 'in_progress', 'resolved'], i), subject, c.manager],
  );
}

await db.query(`INSERT INTO audit_log (user_id, action, entity, details) VALUES ($1, 'seed', 'system', '{"note":"demo data loaded"}')`, [ids.admin]);
const reminders = await generateReminders();
console.log(`Seed complete: ${DEMO_USERS.length} users, ${clientIds.length} clients, ${seq} contracts, 10 inquiries, ${reminders} reminders`);
await db.close();
