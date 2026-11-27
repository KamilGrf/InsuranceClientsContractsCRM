// Creates the first administrator from ADMIN_LOGIN / ADMIN_PASSWORD env variables.
import bcrypt from 'bcryptjs';
import * as db from '../src/db/index.js';
import { migrate } from '../src/db/migrate.js';

const login = process.env.ADMIN_LOGIN;
const password = process.env.ADMIN_PASSWORD;
if (!login || !password || password.length < 8) {
  console.error('Set ADMIN_LOGIN and ADMIN_PASSWORD (min 8 chars) in the environment.');
  process.exit(1);
}
await db.init();
await migrate();
const exists = await db.query('SELECT 1 FROM users WHERE login = $1', [login]);
if (exists.rows[0]) {
  console.error('User already exists');
  process.exit(1);
}
await db.query(`INSERT INTO users (login, full_name, role, password_hash) VALUES ($1, 'Администратор', 'admin', $2)`, [login, await bcrypt.hash(password, 10)]);
console.log(`Administrator "${login}" created`);
await db.close();
