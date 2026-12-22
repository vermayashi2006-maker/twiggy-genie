import { openDb } from './db.ts';
import { createServer } from './server.ts';
const db = await openDb(process.env.DATABASE_URL, process.env.PGLITE_DIR ?? '.data');
const port = Number(process.env.PORT ?? 3000);
createServer(db).listen(port, () => console.log(`listening on ${port}`));
