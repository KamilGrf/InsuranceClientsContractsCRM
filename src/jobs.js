import cron from 'node-cron';
import { config } from './config.js';
import { runDailyJob } from './services/reminders.js';

let task = null;

export function startJobs() {
  if (!config.jobsEnabled || task) return;
  task = cron.schedule(
    '0 9 * * *',
    async () => {
      try {
        console.log('[job] daily reminders', await runDailyJob());
      } catch (e) {
        console.error('[job] daily reminders failed', e);
      }
    },
    { timezone: config.timezone },
  );
}

export function stopJobs() {
  task?.stop();
  task = null;
}
