import { createApp } from './app.js';
import { config } from './config.js';
import * as db from './db/index.js';
import { migrate } from './db/migrate.js';
import { startJobs, stopJobs } from './jobs.js';
import { expireContracts } from './services/reminders.js';

await db.init();
const applied = await migrate();
if (applied.length) console.log('Applied migrations:', applied.join(', '));
await expireContracts();

const usersCount = Number((await db.query('SELECT count(*) FROM users')).rows[0].count);
if (usersCount === 0) console.warn('No users yet. Run "npm run seed" (demo data) or "npm run create-admin".');

const server = createApp().listen(config.port, () => {
  console.log(`Insurance AIS listening on http://localhost:${config.port} (db: ${db.kind()})`);
});
startJobs();

async function shutdown() {
  stopJobs();
  server.close();
  await db.close();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
