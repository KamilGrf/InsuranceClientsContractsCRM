import nodemailer from 'nodemailer';
import { config } from '../config.js';
import { query } from '../db/index.js';

let transporter = null;
const getTransporter = () => {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.port === 465,
      auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
    });
  }
  return transporter;
};

// Active contracts past their end date become expired.
export async function expireContracts() {
  const { rows } = await query(`UPDATE contracts SET status = 'expired', updated_at = now() WHERE status = 'active' AND end_date < CURRENT_DATE RETURNING id`);
  return rows.length;
}

// For each active contract the nearest passed threshold (e.g. 30/14/7 days) creates one reminder per recipient.
export async function generateReminders(days = config.reminderDays) {
  const max = Math.max(...days);
  const { rows } = await query(
    `SELECT k.id, k.number, k.end_date, k.manager_id, (k.end_date - CURRENT_DATE) AS days_left,
            t.name AS type_name, c.name AS client_name, c.email AS client_email, c.type AS client_type,
            c.consent_pd_at, u.full_name AS manager_name
     FROM contracts k
     JOIN clients c ON c.id = k.client_id
     JOIN insurance_types t ON t.id = k.insurance_type_id
     JOIN users u ON u.id = k.manager_id
     WHERE k.status = 'active' AND NOT c.archived AND k.end_date >= CURRENT_DATE AND k.end_date <= CURRENT_DATE + $1::int
       AND NOT EXISTS (SELECT 1 FROM contracts n WHERE n.previous_contract_id = k.id)`,
    [max],
  );
  let created = 0;
  for (const k of rows) {
    const left = Number(k.days_left);
    const threshold = Math.min(...days.filter((d) => d >= left));
    const kind = `renewal_${threshold}`;
    const managerText = `Договор ${k.number} (${k.type_name}, клиент «${k.client_name}») заканчивается ${k.end_date}: осталось ${left} дн. Свяжитесь с клиентом для продления.`;
    const clientText = `Здравствуйте, ${k.client_name}! Срок действия договора ${k.number} (${k.type_name}) заканчивается ${k.end_date}. Для продления свяжитесь с вашим менеджером: ${k.manager_name}.`;
    const r1 = await query(
      `INSERT INTO notifications (contract_id, kind, recipient, channel, user_id, scheduled_for, status, sent_at, message)
       VALUES ($1, $2, 'manager', 'inapp', $3, CURRENT_DATE, 'sent', now(), $4) ON CONFLICT (contract_id, kind, recipient) DO NOTHING`,
      [k.id, kind, k.manager_id, managerText],
    );
    created += r1.affectedRows ?? r1.rowCount ?? 0;
    // Client notices are sent only for companies or persons with recorded consent.
    const allowed = k.client_email && (k.client_type === 'company' || k.consent_pd_at);
    if (allowed) {
      const channel = config.smtp.host ? 'email' : 'log';
      const r2 = await query(
        `INSERT INTO notifications (contract_id, kind, recipient, channel, scheduled_for, message)
         VALUES ($1, $2, 'client', $3, CURRENT_DATE, $4) ON CONFLICT (contract_id, kind, recipient) DO NOTHING`,
        [k.id, kind, channel, clientText],
      );
      created += r2.affectedRows ?? r2.rowCount ?? 0;
    }
  }
  return created;
}

export async function dispatchPending() {
  const { rows } = await query(
    `SELECT n.id, n.channel, n.message, n.kind, c.email
     FROM notifications n JOIN contracts k ON k.id = n.contract_id JOIN clients c ON c.id = k.client_id
     WHERE n.status = 'pending' AND n.scheduled_for <= CURRENT_DATE ORDER BY n.id`,
  );
  let sent = 0;
  let failed = 0;
  for (const n of rows) {
    try {
      if (n.channel === 'email') {
        await getTransporter().sendMail({ from: config.smtp.from, to: n.email, subject: 'Напоминание о продлении договора страхования', text: n.message });
      } else {
        console.log(`[notify:${n.kind}] ${n.email}: ${n.message}`);
      }
      await query(`UPDATE notifications SET status = 'sent', sent_at = now(), error = NULL WHERE id = $1`, [n.id]);
      sent++;
    } catch (e) {
      await query(`UPDATE notifications SET status = 'failed', error = $2 WHERE id = $1`, [n.id, String(e.message).slice(0, 500)]);
      failed++;
    }
  }
  return { sent, failed };
}

export async function runDailyJob() {
  const expired = await expireContracts();
  const created = await generateReminders();
  const { sent, failed } = await dispatchPending();
  return { expired, created, sent, failed };
}
