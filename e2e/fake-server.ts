// Test-only server with a scripted model, for UI tests that must not call a real LLM.
import { openDb } from '../src/db.ts';
import { createServer } from '../src/server.ts';
const db = await openDb();
createServer(db, 10000, async ({ messages, onText }) => {
  const last = messages.at(-1);
  if (typeof last.content === 'string') return { content: [{ type: 'tool_use', id: 'c1', name: 'view_cart', input: {} }] };
  onText?.('Your cart is empty.');
  return { content: [{ type: 'text', text: 'Your cart is empty.' }] };
}).listen(Number(process.env.PORT ?? 3992));
