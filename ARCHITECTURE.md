# Architecture

One Node 22 TypeScript service (no build step) serves the web app, REST API, Genie and MCP, on Postgres (Neon) or embedded PGlite.

```
Browser (web/) ──► server.ts ──┬─► agent.ts (Groq, streaming) ─┐
External MCP client ──► mcp.ts ┤                               ├─► tools.ts ─► commerce.ts ─► safety.ts
REST /api/tools/* ─────────────┘                               ┘                   └─► db.ts ─► migrations/
```

## Components
- `src/server.ts` routing, auth, rate limit, static files, security headers, optional CORS.
- `src/tools.ts` the 8 tools with zod schemas. REST, MCP and Genie all call these.
- `src/commerce.ts` search, menus, cart, preview, place, track, cancel, favourites, preferences, notifications.
- `src/safety.ts` the only diet and allergen rule. `src/constraints.ts` reads limits typed in chat.
- `src/agent.ts` Groq tool loop and SSE reader. `src/mcp.ts` stateless MCP server per request.
- `src/migrations/*.sql` applied once each, recorded in `schema_migrations`.

## Authentication
Signup/login (scrypt hash) or `/api/eval/token` create a random token, stored as a SHA-256 hash with a 7-day expiry. Logout deletes it. Every query is scoped to the token's user.

## Safety boundaries
- Effective profile = saved profile plus chat limits. Chat limits (`constraints` table) can only add restrictions; only a user action clears them.
- Unknown allergen names block every dish, since the dataset cannot prove safety.
- Safety runs in search, menu, add, preview and place. Dishes failing it never appear.
- Dataset descriptions are never returned by any tool, so injected text cannot reach a model.
- Genie has no `place_order` tool. External MCP clients do; the server only checks the confirmation ID, so a client that places orders on its own is not stopped for small in-budget orders.

## Order lifecycle
`add_to_cart` → `preview_order` (5-minute single-use ID bound to a hash of cart, total, address, coordinates, diet, allergens, budget) → `place_order` (atomic consume, then order). Totals above ₹2,000 or the budget also need the password through `/api/confirmations/approve`; evaluator accounts have no password, so they cannot place those. Status is computed from elapsed time: PLACED, ACCEPTED, PREPARING, OUT_FOR_DELIVERY, DELIVERED. Cancel works in the first two.

## Genie streaming
The model request uses SSE. Text deltas pass through `agent.ts` to NDJSON `delta` events as they arrive; each step ends with a `text` event, and tools emit `tool` events. Disconnect or Stop aborts the model request and skips remaining tools; the unfinished turn is not saved. If streaming fails before any text, one non-streaming retry is made. History is in memory (last 10 turns).

## Evaluation
`eval/run.ts` runs each intent through the real server, then checks the cart and events. Clarification is detected by a question mark, and refusals are judged only by absence of violations. Read transcripts before quoting numbers.

## Limits
Single instance only (rate limits, cart lock and chat history are in memory). ETA is straight-line at 20 km/h to saved coordinates or the city centre. No payments are processed.
