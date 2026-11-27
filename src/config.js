import 'dotenv/config';
import crypto from 'node:crypto';

const env = process.env;
const isProd = env.NODE_ENV === 'production';

let jwtSecret = env.JWT_SECRET;
if (!jwtSecret) {
  if (isProd) throw new Error('JWT_SECRET is required in production');
  // Dev/test only: tokens become invalid after restart.
  jwtSecret = crypto.randomBytes(32).toString('hex');
}

export const config = {
  env: env.NODE_ENV || 'development',
  isProd,
  port: Number(env.PORT) || 3000,
  jwtSecret,
  jwtTtl: env.JWT_TTL || '8h',
  databaseUrl: env.DATABASE_URL || '',
  // Embedded PostgreSQL (PGlite) folder used when DATABASE_URL is empty.
  dataDir: env.PGLITE_DIR || './data/pglite',
  timezone: env.APP_TIMEZONE || 'Europe/Moscow',
  jobsEnabled: env.JOBS_ENABLED !== 'false',
  reminderDays: (env.REMINDER_DAYS || '30,14,7').split(',').map(Number).filter(Boolean).sort((a, b) => b - a),
  smtp: {
    host: env.SMTP_HOST || '',
    port: Number(env.SMTP_PORT) || 587,
    user: env.SMTP_USER || '',
    pass: env.SMTP_PASS || '',
    from: env.SMTP_FROM || 'no-reply@example.com',
  },
};
