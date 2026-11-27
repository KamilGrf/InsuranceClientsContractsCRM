import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { PGlite, types as pgliteTypes } from '@electric-sql/pglite';
import { config } from '../config.js';

// DATE and NUMERIC are kept as strings to avoid timezone shifts and float rounding.
pg.types.setTypeParser(1082, (v) => v);
pg.types.setTypeParser(1700, (v) => v);

let driver = null;

export async function init(options = {}) {
  if (driver) return driver;
  const url = options.databaseUrl ?? config.databaseUrl;
  if (url) {
    const pool = new pg.Pool({ connectionString: url, options: `-c timezone=${config.timezone}` });
    driver = {
      kind: 'pg',
      query: (text, params) => pool.query(text, params),
      exec: (sql) => pool.query(sql),
      async tx(fn) {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const result = await fn({ query: (t, p) => client.query(t, p) });
          await client.query('COMMIT');
          return result;
        } catch (e) {
          await client.query('ROLLBACK');
          throw e;
        } finally {
          client.release();
        }
      },
      close: () => pool.end(),
    };
  } else {
    const dataDir = options.dataDir ?? config.dataDir;
    if (dataDir !== 'memory://') fs.mkdirSync(path.resolve(dataDir), { recursive: true });
    const db = new PGlite({
      dataDir: dataDir === 'memory://' ? undefined : dataDir,
      parsers: { [pgliteTypes.DATE]: (v) => v, [pgliteTypes.NUMERIC]: (v) => v },
    });
    await db.waitReady;
    await db.exec(`SET TIME ZONE '${config.timezone}'`);
    driver = {
      kind: 'pglite',
      query: (text, params) => db.query(text, params),
      exec: (sql) => db.exec(sql),
      tx: (fn) => db.transaction((t) => fn({ query: (q, p) => t.query(q, p) })),
      close: () => db.close(),
    };
  }
  return driver;
}

function current() {
  if (!driver) throw new Error('Database is not initialised; call init() first');
  return driver;
}

export const query = (text, params) => current().query(text, params);
export const exec = (sql) => current().exec(sql);
export const tx = (fn) => current().tx(fn);
export const kind = () => current().kind;

export async function close() {
  if (!driver) return;
  await driver.close();
  driver = null;
}
