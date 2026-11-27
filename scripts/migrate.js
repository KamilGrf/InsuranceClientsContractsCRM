import * as db from '../src/db/index.js';
import { migrate } from '../src/db/migrate.js';

await db.init();
const applied = await migrate();
console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Database is up to date');
await db.close();
