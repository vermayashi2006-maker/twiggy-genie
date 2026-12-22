import { openDb } from './db.ts';
import { importDataset } from './dataset.ts';
const db = await openDb(process.env.DATABASE_URL, process.env.PGLITE_DIR ?? '.data');
const c = await importDataset(db, process.env.DATA_DIR ?? 'data/twiggy_genie_v1');
console.log(c);
await db.close();
if (c.restaurants !== 120 || c.dishes !== 3000) process.exit(1);
