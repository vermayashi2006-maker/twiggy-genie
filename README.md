# Twiggy Genie

AI food ordering: web app, Genie assistant and MCP server.

## Run on Windows
1. Install Node.js 22 LTS.
2. Extract the official dataset ZIP so that `data\twiggy_genie_v1\dishes.json` exists.
3. Double-click `setup.bat`.
4. Open `.env` in Notepad and set `GROQ_API_KEY`.
5. Double-click `start.bat`, then open http://localhost:3000 and create an account.

`eval.bat` runs the 40-intent evaluation (uses your Groq quota). Tests: `npm test`; types: `npm run typecheck`.

## API
- `POST /api/eval/token` `{diet,allergens,city,budget}` → `{token}`
- `POST /api/auth/signup` (same fields plus `email,password,address`), `POST /api/auth/login`
- `GET|PUT /api/profile` with `Authorization: Bearer <token>`
- `POST /api/tools/<tool>`: same logic as MCP, JSON arguments

## MCP
Streamable HTTP, stateless, `POST /mcp` with the Bearer token. Tools: search_restaurants, get_menu, add_to_cart, view_cart, preview_order, place_order, track_order, cancel_order.

## Behaviour and limits
- Confirmation IDs last 5 minutes, work once, and fail if the cart, address or profile changed.
- Totals over ₹2000 need `POST /api/confirmations/approve` `{confirmation_id,password}`; accounts without a password (evaluator tokens) cannot place them. Over budget needs `confirm_over_budget`, which is client-supplied.
- ETA uses profile `lat`/`lng` when set, else the city centre; straight line at 20 km/h. Address text is not geocoded.
- Delivery fee: `DELIVERY_FEE`, waived from `FREE_DELIVERY_ABOVE` if above 0. Order status advances by elapsed time.

## Genie and evaluation
Set `GROQ_API_KEY` in `.env`, then run `npm run eval` (all 40 intents, writes `eval/report.json`). **No real evaluation has been run yet, so there are no M6 results.** The eval uses an embedded database.

## MCP Inspector
`npx @modelcontextprotocol/inspector`, choose Streamable HTTP, URL `http://localhost:3000/mcp`, header `Authorization: Bearer <token>`.

## Deploy (not yet done or tested)
1. Neon: create a database; from your machine run set `DATABASE_URL` in `.env`, then `npm run import`.
2. Render: new Blueprint from `render.yaml`; set `DATABASE_URL`, `GROQ_API_KEY`.
3. Vercel: put the Render URL in `web/vercel.json`, deploy with `web/` as root.

## Walkthrough
See `ARCHITECTURE.md`.
