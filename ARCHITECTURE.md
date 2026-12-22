# Architecture
One Node/TypeScript service serves the web app, REST, Genie and MCP. Postgres (Neon) or embedded PGlite.

web/ ─┐
Genie (agent.ts) ─┼─ tools.ts ─ commerce.ts ─ safety.ts ─ db.ts
MCP (mcp.ts) ─────┘

## Security model (walkthrough points)
- `safety.ts` is the only diet/allergen rule; search, menu, cart, preview and place all apply it. Jain requires `jain_friendly` and veg.
- Every query is scoped by the user id from the Bearer token. Tokens are random, stored hashed, expire in 7 days. Passwords use scrypt.
- Confirmation: 5 minutes, single use (atomic update), bound to a hash of cart, total, address, coordinates and safety profile.
- Above ₹2000 the password is also required. Over-budget uses a client flag.
- Restaurant descriptions never reach tool output, so injections cannot reach a model.
- Genie has no place_order tool. External MCP clients do, as M3 requires; the server cannot prove their user agreed.
- UI renders text nodes only, under CSP `default-src 'self'`.

## Simplifications
- Order status is computed from elapsed time (`SIM_STEP_SECONDS`), no background worker.
- ETA: preparation plus straight-line travel at 20 km/h; saved lat/lng, else city centre.
- Genie history and rate limits are in memory: lost on restart, single instance only.
- Genie streams tool events and replies as they finish, not token by token.

## Evaluation
`eval/run.ts` checks cart state and tool events. Clarification is detected by a question mark, refusal quality is not judged, and confirmation is checked by whether a preview happened. Read each transcript before claiming a pass.
