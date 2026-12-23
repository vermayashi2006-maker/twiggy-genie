# Twiggy Genie

AI food ordering built on the official Twiggy Genie dataset (120 restaurants, 3,000 dishes, 40 sample intents). It has a web app, a Genie chat assistant, and a remote MCP server that share the same commerce code and safety rules.

## Status
See `PROJECT_STATUS.md` for what is verified. Not yet done: a real-model evaluation run, deployment, and several bonus features.

## Requirements
Node.js 22.9 or newer. The dataset ZIP is not included; extract it so that `data/twiggy_genie_v1/dishes.json` exists. Check its terms before publishing it.

## Run locally
```
npm install
cp .env.example .env        # Windows: setup.bat does this
npm run import              # loads the dataset; safe to repeat
npm start                   # http://localhost:3000
```
Windows: `setup.bat`, then `start.bat`. Stop the server before running `npm run import` again, because the embedded database allows one process.

Edit `.env` with a text editor and set `GROQ_API_KEY` for Genie. The app works without it, except the Genie page.

## Environment variables
| Name | Purpose |
|---|---|
| `DATABASE_URL` | Postgres/Neon URL. Empty uses an embedded database in `PGLITE_DIR` |
| `PG_POOL_MAX` | Database connections when `DATABASE_URL` is set (default 5) |
| `DATA_DIR` | Extracted dataset folder (import and tests) |
| `GROQ_API_KEY`, `LLM_MODEL` | Genie and evaluation; default model `openai/gpt-oss-120b` |
| `PORT`, `RATE_LIMIT`, `TRUST_PROXY` | Server port, POSTs per IP per minute, use `X-Forwarded-For` behind a proxy |
| `SIM_STEP_SECONDS` | Seconds between simulated order statuses |
| `DELIVERY_FEE`, `FREE_DELIVERY_ABOVE` | Fee policy in rupees (0 = no free delivery) |
| `CORS_ORIGIN` | Only if the frontend is on another origin |
| `PRICE_IN_PER_MTOK`, `PRICE_OUT_PER_MTOK` | Your model prices, for the evaluation cost estimate |

## Group ordering
Host: open **Group**, pick a restaurant, create the group and share the invite link (valid 2 hours). Friends open the link, sign in and join. Everyone adds only dishes that suit their own diet and allergens. The host reviews and confirms; totals above ₹2,000, or a share above a person's budget, need the host's password. Delivery fee is split evenly between people with items. Checked with two real browser sessions (`e2e/group.py`) and `test/group.test.ts`.

## Recommendations
The dashboard's **Picked for you** list uses your diet, allergens (including chat limits), budget, city, ratings, time of day (India time), saved preferences and order history, and says why each dish is shown. Weather is used only if `WEATHER_API_KEY` (OpenWeatherMap) is set; otherwise, or if the service fails, weather is ignored and the page says so. `GET /api/recommendations`.

## Evaluation sets
`eval/hinglish.json` holds 30 Hinglish/Hindi cases. Run them with a real model: `INTENTS_FILE=eval/hinglish.json npm run eval` (Windows: `set INTENTS_FILE=eval/hinglish.json` first). Without a model, `test/hinglish-cases.test.ts` checks that the stated limits are read and enforced. `test/hidden.test.ts` has 15 scenario tests.

## Voice
On Genie, **Speak** uses the browser's speech recognition (English/Hinglish or Hindi). Text goes into the box for you to check and edit; nothing is sent automatically. Tick **Read replies aloud** for spoken replies and order summaries. Voice cannot confirm an order: only the on-screen Confirm button can. Hindi in Devanagari is understood for allergies, diet and budget. Manual microphone steps: `docs/VOICE_TEST_CHECKLIST.md`. Needs Chrome or Edge.

## Groq: exact commands
```
copy .env.example .env      (macOS/Linux: cp)   then put your key after GROQ_API_KEY= in .env
npm run eval                (Windows: eval.bat)  writes eval/report.json
```
Optionally set `LLM_MODEL`, `PRICE_IN_PER_MTOK` and `PRICE_OUT_PER_MTOK`. Failure handling (retries on 429 and 5xx, no retry on 401, network errors, interrupted streams) is tested with mocked responses only. Live Groq is UNVERIFIED until you run it.

## Tests
```
npm run typecheck
npm test                    # DATA_DIR in .env enables the dataset tests; without it 3 are skipped
pip install playwright && playwright install chromium
BASE=http://localhost:3000 python3 e2e/smoke.py     # server must be running
BASE=http://localhost:3000 python3 e2e/group.py     # two-browser group order
PORT=3992 node --experimental-strip-types e2e/fake-server.ts   # then: BASE=http://localhost:3992 python3 e2e/voice.py
```
`npm run eval` runs all 40 intents against Groq and writes `eval/report.json`. It uses your key and quota, and results need human review (see ARCHITECTURE.md).

## API
Authenticated calls send `Authorization: Bearer <token>`.
- `POST /api/eval/token` `{diet, allergens, city, budget}` returns `{token}`
- `POST /api/auth/signup` (profile fields plus `email`, `password`), `/api/auth/login`, `/api/auth/logout`
- `GET|PUT /api/profile`, `GET /api/orders`, `GET /api/notifications`, `GET /api/dishes?q=&max_price=&cuisine=`
- `GET|POST /api/favourites`, `GET|POST /api/preferences`, `POST /api/constraints/clear`
- `POST /api/tools/<tool>` runs any MCP tool with a JSON body
- `POST /api/confirmations/approve` `{confirmation_id, password}`
- `POST /api/genie` `{message}` streams NDJSON events: `delta`, `text`, `tool`, `usage`, `error`
- `GET /health`

## MCP
Streamable HTTP, stateless, `POST /mcp` with the Bearer token. Tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`. Get a token from `/api/eval/token`, then in MCP Inspector choose Streamable HTTP, URL `http://localhost:3000/mcp`, and add the Authorization header. Checked with the MCP Inspector CLI (all 8 tools, invalid and missing tokens, two users, confirmation replay) against a local server on PostgreSQL 16, and with the official SDK client in `test/mcp.test.ts`. The deployed URL has not been tested.

## Deploy (not yet done or verified)
1. Neon: create a database. Set `DATABASE_URL` in `.env` and run `npm run import` from your machine. Migrations run at startup.
2. Render: new Blueprint from `render.yaml`; set `DATABASE_URL` and `GROQ_API_KEY`. Health check is `/health`.
Check a database before serving: `npm run check:db` (needs `DATABASE_URL` and the dataset) imports, orders and cancels once on it, then deletes its test user. It passed on a local PostgreSQL 16; it has not been run on Neon.
3. Vercel: replace `YOUR-SERVICE` in `web/vercel.json` with your Render host and deploy the `web/` folder.
Free tiers may sleep or expire; check the plan covers your evaluation dates.

## Known limitations
Addresses are not geocoded (ETA uses saved coordinates or the city centre). Recipes, food images, voice, group ordering and recommendations are not built. Streaming from Groq is tested against a mocked response format, not the live service. Order status is computed from elapsed time.

## AI usage disclosure
This project was written with AI assistance (Claude). Genie uses a Groq-hosted model at runtime.
