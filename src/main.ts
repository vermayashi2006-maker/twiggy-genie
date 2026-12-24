
import { openDb } from './db.ts';
import { createServer } from './server.ts';
import { advanceOrders, STEP } from './commerce.ts';

const db = await openDb(
  process.env.DATABASE_URL,
  process.env.PGLITE_DIR ?? '.data'
);

const port = Number(process.env.PORT ?? 3000);

const simulator = setInterval(() => {
  advanceOrders(db).catch(err =>
    console.error('Order simulator error:', err)
  );
}, Math.max(1, STEP()) * 1000);

simulator.unref();

const server = createServer(db);

server.listen(port, () => console.log(`listening on ${port}`));

function shutdown() {
  clearInterval(simulator);

  server.close(async () => {
    await db.close();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
