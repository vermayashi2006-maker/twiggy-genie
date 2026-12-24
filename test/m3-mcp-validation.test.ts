
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { z } from 'zod';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { openDb } from '../src/db.ts';
import { createServer } from '../src/server.ts';

test('M3 MCP authentication and schema validation', async t => {
  const db = await openDb();
  const srv = createServer(db).listen(0);
  const base = `http://localhost:${(srv.address() as any).port}`;

  t.after(async () => {
    await new Promise<void>(resolve => srv.close(() => resolve()));
    await db.close();
  });

  const tokenResponse = await fetch(`${base}/api/eval/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      diet: 'veg',
      allergens: [],
      city: 'Pune',
      budget: 500
    })
  });

  assert.equal(tokenResponse.status, 200);
  const { token } = await tokenResponse.json() as { token: string };
  assert.ok(token);

  const client = new Client({
    name: 'm3-validation-test',
    version: '1.0.0'
  });

  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
      requestInit: {
        headers: { authorization: `Bearer ${token}` }
      }
    })
  );

  t.after(() => client.close());

  await t.test('rejects invalid tool input', async () => {
    const result = await client.callTool({
      name: 'search_restaurants',
      arguments: { max_price: -10 }
    });

    assert.equal(result.isError, true);
  });

  await t.test('accepts valid tool input and output', async () => {
    const result = await client.callTool({
      name: 'view_cart',
      arguments: {}
    });

    assert.notEqual(result.isError, true);
    assert.ok(result.structuredContent);

    assert.deepEqual(
      (result.structuredContent as { items: unknown[] }).items,
      []
    );
  });
});

test('M3 rejects invalid MCP tool output', async t => {
  const mcp = new McpServer({
    name: 'output-validation-test',
    version: '1.0.0'
  });

  mcp.registerTool(
    'invalid_output',
    {
      description: 'Test invalid output',
      inputSchema: {},
      outputSchema: {
        count: z.number()
      }
    },
    async () => ({
      content: [
        { type: 'text' as const, text: 'invalid output' }
      ],
      structuredContent: {
        count: 'not-a-number'
      } as any
    })
  );

  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();

  await mcp.connect(serverTransport);

  const client = new Client({
    name: 'output-test-client',
    version: '1.0.0'
  });

  t.after(async () => {
    await client.close();
    await mcp.close();
  });

  await client.connect(clientTransport);

  const result = await client.callTool({
    name: 'invalid_output',
    arguments: {}
  });

  assert.equal(result.isError, true);
});
