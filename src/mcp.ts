import type { IncomingMessage, ServerResponse } from 'node:http';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Db } from './db.ts';
import { HttpError } from './errors.ts';
import { tools } from './tools.ts';

/** Stateless: a fresh server per request, bound to the authenticated user. */
export async function handleMcp(db: Db, uid: string, req: IncomingMessage, res: ServerResponse, body: unknown) {
  const server = new McpServer({ name: 'twiggy-genie', version: '0.3.0' });
  for (const [name, t] of Object.entries(tools)) {
    server.registerTool(name, { description: t.description, inputSchema: t.input, outputSchema: t.output }, async (args: any) => {
      try {
        const out = await t.run(db, uid, args);
        return { content: [{ type: 'text' as const, text: JSON.stringify(out) }], structuredContent: out };
      } catch (e) {
        if (!(e instanceof HttpError)) console.error(e);
        return { isError: true, content: [{ type: 'text' as const, text: e instanceof HttpError ? e.message : 'internal error' }] };
      }
    });
  }
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on('close', () => { void transport.close(); void server.close(); });
  await server.connect(transport);
  await transport.handleRequest(req, res, body);
}
