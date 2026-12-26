# Twiggy Genie

AI-assisted food ordering built for the India AI Open hackathon. Twiggy Genie combines a web app, a conversational assistant (Genie, running on Groq) and a remote MCP server. All three use the same commerce code and the same server-side safety rules, so a diet, allergen, budget or confirmation rule cannot be skipped by choosing a different entry point.

It is built on the official hackathon dataset (120 restaurants, 3,000 dishes, 40 sample intents).

**Project status.** The project includes a Node.js/TypeScript backend, MCP server, web application, Genie assistant, ordering and safety workflows, group ordering, voice features and recommendations. Automated tests and type checking are available. Live Groq evaluation, cloud deployment and real-microphone behaviour must be verified separately. See [Implementation status](#implementation-status) for feature-level details.

## Recent development updates

The latest development work has also focused on improving the Genie ordering experience:

- Reviewed and refined natural-language order-intent and quantity parsing.
- Checked cart quantity validation and the supported quantity limits.
- Reviewed restaurant and dish dataset records used by the ordering flow.
- Ran evaluation workflows with a limited intent count during development. These runs should not be treated as a complete benchmark.
- Reviewed an additional extracted login/Genie dashboard UI as a reference. It is not integrated into the primary application; the existing `web/` application remains the main frontend.

Live model quality must be evaluated separately from mocked tests. Configure your model provider credentials locally before attempting a live evaluation. Never commit `.env` or API keys.
## Contents
1. [Problem and objectives](#problem-and-objectives)
2. [Implementation status](#implementation-status)
3. [Architecture](#architecture)
4. [Technology stack](#technology-stack)
5. [Quick start](#quick-start)
6. [Environment variables](#environment-variables)
7. [Dataset](#dataset)
8. [Database](#database)
9. [Backend API](#backend-api)
10. [MCP server](#mcp-server)
11. [Genie assistant](#genie-assistant)
12. [Safety and security model](#safety-and-security-model)
13. [Ordering flow](#ordering-flow)
14. [Features](#features)
15. [Frontend](#frontend)
16. [Testing](#testing)
17. [Evaluation](#evaluation)
18. [Deployment](#deployment)
19. [Limitations and roadmap](#limitations-and-roadmap)
20. [AI usage disclosure](#ai-usage-disclosure)

## Problem and objectives
Food apps are built for taps, not for AI assistants, and a chat assistant that can place orders needs hard guarantees: it must never serve an allergen, break a diet, overspend, or order without the person's approval, even if a restaurant description tries to trick it. Objectives:

- A commerce API and a remote MCP server (exact endpoint `/mcp`, eight required tools) that any MCP client can use.
- A multi-turn assistant for English, Hindi and Hinglish with visible tool activity.
- Safety enforced in server code, never only in prompts.
- Honest evaluation: nothing in this repository reports a result that was not measured.

## Implementation status
Legend: **Implemented** (code exists and is covered by a passing test or browser check), **Partial**, **Not implemented**, **Not verified** (code exists but has not been exercised against the real service or device).

| Area | Status | Evidence / note |
|---|---|---|
| Signup, login, logout, profile, per-user isolation | Implemented | `test/m1.test.ts`, `test/hidden.test.ts` |
| Evaluator token `POST /api/eval/token` | Implemented | `test/m1.test.ts`; used as MCP Bearer token in tests |
| Restaurant search, filters, dish search, menus | Implemented | `test/mcp.test.ts`, `test/dishes.test.ts`; filter correctness is only partly asserted |
| Cart, preview, confirmation, order placement | Implemented | `test/mcp.test.ts`, `test/hidden.test.ts` |
| Order lifecycle, tracking, cancellation | Implemented | Lifecycle test shifts timestamps instead of waiting |
| MCP server, 8 tools, Bearer auth | Implemented | SDK client in `test/mcp.test.ts`, `test/hidden.test.ts` |
| MCP Inspector, real Postgres 16 check | Implemented (manual) | Run once locally during development; not part of the test suite and not Neon |
| Diet rules (veg, Jain, eggetarian, non-veg) | Implemented | `test/safety.test.ts`, `test/hidden.test.ts` |
| Allergen ontology, unknown allergens, chat-stated limits | Implemented | `test/safety.test.ts`, `test/hinglish*.test.ts` |
| Budget and above ₹2,000 password approval | Implemented | `test/safety.test.ts`, `test/hidden.test.ts` |
| Prompt-injection protection | Implemented | Descriptions never leave the database; tested on all 6 injected records |
| Genie agent, streaming, cancellation, fallbacks | Implemented against mocks | `test/stream.test.ts`, `test/groq.test.ts`; **live Groq not verified** |
| Hinglish / Hindi understanding | Partial | Allergy, diet and budget phrases are parsed by code and tested. Quantities, corrections and clarification rely on the model: **not verified** |
| Group ordering | Implemented | `test/group.test.ts`; two-browser `e2e/group.py` |
| Voice input and spoken output | Implemented against a fake speech engine | `e2e/voice.py`; **real microphone not verified** |
| Recommendations, saved preferences | Implemented | `test/recommend.test.ts`, `test/dishes.test.ts`; weather tested with a mock only |
| Notifications, order details, auto-refreshing history | Implemented | `e2e/smoke.py` |
| Favourites | Implemented | `e2e/smoke.py` |
| Real evaluation of the 40 + 30 intents | Not verified | Script exists; never run with a real model |
| Recipes | Not implemented | Page shows a notice only; the dataset has no recipes |
| Food images | Not implemented | |
| Neon, Render, Vercel deployment | Not verified | Configuration files exist; nothing deployed |
| Twilio / SMS / phone calls | Not implemented | |
| Payments | Not implemented | Bills show totals; no payment is taken |

## Architecture
One Node.js service serves the static web app, the REST API, the Genie stream and the MCP endpoint. There is no build step.

```mermaid
flowchart LR
  B[Browser<br/>web/app.js] -->|REST + NDJSON| S[server.ts]
  M[External MCP client] -->|POST /mcp, Bearer| S
  S --> A[agent.ts<br/>Groq tool loop]
  S --> T[tools.ts<br/>8 tools, zod schemas]
  S --> G[groups.ts]
  S --> R[recommend.ts]
  A -->|same tools, no place_order| T
  T --> C[commerce.ts]
  G --> C
  R --> C
  C --> F[safety.ts + constraints.ts]
  C --> D[(PostgreSQL / PGlite)]
  A -.->|HTTPS, API key| Q[Groq API]
  R -.->|optional| W[OpenWeatherMap]
```

| File | Responsibility |
|---|---|
| `src/server.ts` | Routing, authentication, rate limit, static files, security headers, optional CORS |
| `src/tools.ts` | The 8 tools with typed input and output schemas; shared by REST, MCP and Genie |
| `src/commerce.ts` | Search, menus, cart, preview, place, track, cancel, favourites, preferences, notifications, dish search |
| `src/safety.ts` | The single diet and allergen rule and the allergen ontology |
| `src/constraints.ts` | Reads limits typed in chat (Roman and Devanagari) and stores them server-side |
| `src/agent.ts` | Groq client (streaming SSE), tool loop, history, cancellation |
| `src/mcp.ts` | Stateless MCP server per request using the official SDK |
| `src/groups.ts` | Group ordering |
| `src/recommend.ts` | Recommendations |
| `src/db.ts`, `src/migrations/` | Database connection and versioned migrations |
| `src/dataset.ts`, `src/import.ts` | Idempotent dataset import |
| `web/` | Static front end (`index.html`, `app.js`, `style.css`) |
| `eval/`, `scripts/`, `e2e/` | Evaluation runner and case files, database check, browser tests |

## Technology stack
- **Runtime:** Node.js 22.9 or newer (`engines` in `package.json`), TypeScript run directly with `--experimental-strip-types`; `tsc` is used for type checking only.
- **Server:** Node `http` module, no web framework.
- **Database:** PostgreSQL through `pg` (production) or embedded PostgreSQL through `@electric-sql/pglite` (default for local use and tests).
- **MCP:** `@modelcontextprotocol/sdk` (Streamable HTTP, stateless), `zod`, `zod-to-json-schema`.
- **AI:** Groq's OpenAI-compatible chat completions API, called with `fetch`. Default model `openai/gpt-oss-120b`, set by `LLM_MODEL`. **You must supply your own `GROQ_API_KEY`.**
- **Front end:** vanilla JavaScript, hash routing, browser Web Speech API for voice. No framework, no build.
- **Testing:** `node --test`, Playwright (Python) for browser checks.
- **Deployment files:** `render.yaml`, `web/vercel.json`.

## Quick start
Requires Node.js 22.9+. The dataset is not included; see [Dataset](#dataset).

```bash
npm install
cp .env.example .env          # then edit .env (see below)
npm run import                # loads the dataset; safe to repeat
npm start                     # http://localhost:3000
```
Windows PowerShell: install Node.js 22.9 or newer, then run `npm install`. Copy `.env.example` to `.env` using `Copy-Item .env.example .env`, edit `.env` locally, run `npm run import`, and start with `npm start`. Run `npm test` and `npm run typecheck` to verify the project. The batch scripts are optional and have not been verified on Windows.

Stop the server before `npm run import`, because the embedded database allows one process. Genie needs `GROQ_API_KEY` in `.env`; the rest of the app works without it.

Commands from `package.json`:

| Command | Purpose |
|---|---|
| `npm start` | Start the server (`src/main.ts`) |
| `npm run import` | Import the dataset (`src/import.ts`) |
| `npm test` | Run all tests (`test/*.test.ts`) |
| `npm run typecheck` | `tsc` |
| `npm run check:db` | End-to-end check against the database in `DATABASE_URL` (`scripts/pg-check.ts`) |
| `npm run eval` | Run the evaluation with Groq (`eval/run.ts`) |

## Environment variables
All names come from `.env.example`; values are never committed.

| Name | Purpose | Default |
|---|---|---|
| `DATABASE_URL` | PostgreSQL/Neon connection string; empty uses embedded PGlite | empty |
| `PGLITE_DIR` | Folder of the embedded database | `.data` |
| `PG_POOL_MAX` | Connections when `DATABASE_URL` is set | 5 |
| `DATA_DIR` | Extracted dataset folder | `data/twiggy_genie_v1` |
| `PORT` | HTTP port | 3000 |
| `RATE_LIMIT` | POST requests (and every `/mcp` request) per IP per minute | 300 |
| `TRUST_PROXY` | Set to 1 behind a proxy so limits use `X-Forwarded-For` | unset |
| `CORS_ORIGIN` | Allow one other origin; not needed with the Vercel rewrite | unset |
| `SIM_STEP_SECONDS` | Seconds between simulated order statuses | 30 |
| `DELIVERY_FEE`, `FREE_DELIVERY_ABOVE` | Fee in rupees; subtotal that waives it (0 = never) | 30, 0 |
| `GROQ_API_KEY`, `LLM_MODEL` | Genie and evaluation | none, `openai/gpt-oss-120b` |
| `PRICE_IN_PER_MTOK`, `PRICE_OUT_PER_MTOK` | Your model prices, for the evaluation cost estimate | empty |
| `WEATHER_API_KEY` | Optional OpenWeatherMap key | empty |

`LLM_BACKOFF_MS` (retry wait for model calls, default 1000) is also read by the code and used by tests.

## Dataset
Official data in `data/twiggy_genie_v1/`: `restaurants.json/.csv`, `dishes.json/.csv`, `intents.json`, `README.md`. It is not committed (see `.gitignore`); check its terms before publishing it.

| Fact | Value (checked against the supplied files) |
|---|---|
| Restaurants | 120 in 6 cities: Bengaluru, Chennai, Delhi, Hyderabad, Mumbai, Pune (20 each) |
| Cuisines | Biryani, Chinese, Desserts, Healthy, North Indian, Seafood, South Indian, Street Food |
| Dishes | 3,000 (25 per restaurant): 2,032 veg, 193 egg, 775 non-veg; 768 marked Jain-friendly; prices ₹92 to ₹706 |
| Closed restaurants | 9 |
| Prompt-injection records | 6 restaurant descriptions (R023, R041, R058, R096, R111, R118) |
| Intents | 40, each with `id`, `profile`, `text`, `expect` |

Restaurant fields: `id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band`. Dish fields: `id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating`. The import maps these fields one to one and runs in one statement per table with `on conflict do update`, so repeating it is safe. It prints and checks 120 restaurants and 3,000 dishes.

Dataset text is treated as untrusted. Descriptions are stored but **never returned by any tool or API**.

## Database
PostgreSQL schema, applied once each at startup from `src/migrations/` and recorded in `schema_migrations`. Add changes as new numbered files; never edit applied ones.

| Table | Purpose |
|---|---|
| `restaurants`, `dishes` | Imported dataset |
| `users` | Email and scrypt password hash (null for evaluator accounts), city, address, optional `lat`/`lng`, diet, allergens, budget |
| `sessions` | SHA-256 of the Bearer token, user, 7-day expiry |
| `cart_items` | One row per user and dish (quantity 1 to 50) |
| `confirmations` | Single-use order confirmations: snapshot hash, expiry, `approved_at`, `used_at` |
| `orders` | Placed orders (items as JSON, total, address, ETA, cancellation time) |
| `favourites` | Saved restaurants per user |
| `constraints` | Allergens, diet and budget the user stated in chat |
| `preferences` | Saved food preferences (max 30, 100 characters each) |
| `groups`, `group_members`, `group_items` | Group orders |

Migrations: `001_initial.sql`, `002_groups.sql`. With `DATABASE_URL` empty the app uses PGlite stored in `PGLITE_DIR`. `npm run check:db` imports the dataset, then searches, adds, previews, places, replays and cancels an order on the database in `DATABASE_URL` and deletes its test user. It passed once on a local PostgreSQL 16 during development; it has **not** been run on Neon.

## Backend API
Authenticated routes need `Authorization: Bearer <token>`. Errors are JSON `{ "error": "..." }`; unexpected failures return a generic message.

| Method and path | Purpose |
|---|---|
| `POST /api/eval/token` | `{diet, allergens, city, budget}` returns `{token}`. Creates a password-less account |
| `POST /api/auth/signup`, `/login`, `/logout` | Signup needs profile fields plus `email`, `password` (8+ characters). Logout deletes the token |
| `GET`, `PUT /api/profile` | Profile: city (one of the six), address, optional `lat`/`lng`, diet, allergens, budget |
| `POST /api/tools/<tool>` | Runs any of the 8 tools with a JSON body (same code as MCP) |
| `POST /api/confirmations/approve` | `{confirmation_id, password}`: password approval for large or over-budget orders |
| `GET /api/orders`, `/api/notifications` | Order history with live status; notifications derived from order status |
| `GET /api/dishes?q=&max_price=&cuisine=` | Safe dishes in the user's city (max 30) |
| `GET`, `POST /api/favourites` | `{restaurant_id, on}` |
| `GET`, `POST /api/preferences` | `{add}` or `{remove}` |
| `POST /api/constraints/clear` | Clears limits stated in chat |
| `GET /api/recommendations` | Recommended dishes with reasons |
| `POST /api/genie` | `{message}`; streams NDJSON events `delta`, `text`, `tool`, `usage`, `error` |
| `POST /api/groups`, `/api/groups/join` | Create (`restaurant_id`, `name`) and join (`token`, `name`) |
| `GET /api/groups/:id`; `POST /api/groups/:id/{items,leave,close,preview,place}` | Group order actions |
| `GET /health` | Database health check |
| `POST /mcp` | MCP endpoint |
| `GET /`, `/app.js`, `/style.css` | Web app |

Other behaviour: request bodies over 16 KB are rejected; responses carry `X-Content-Type-Options`, `X-Frame-Options: DENY` and `Referrer-Policy`; the web app is served with `Content-Security-Policy: default-src 'self'`.

## MCP server
- **Endpoint:** `POST /mcp`, Streamable HTTP, stateless (a new server per request, bound to the authenticated user). Other methods return 405 (with a valid token).
- **Authentication:** `Authorization: Bearer <token>` from signup, login or `/api/eval/token`. Missing or invalid tokens get 401 before any MCP processing.
- **Compatibility:** tested with the official SDK client (`test/mcp.test.ts`, `test/hidden.test.ts`) and once with the MCP Inspector CLI on a local server. Not tested against a deployed URL.
- Tool errors return `isError` with a readable message; successful calls return `structuredContent` that matches the declared output schema.

| Tool | Input (`?` optional) | Output | Responsibility |
|---|---|---|---|
| `search_restaurants` | `query?, cuisine?, max_price?, min_rating?, max_eta?` | `restaurants[]` (id, name, cuisine, rating, eta_minutes, min_price) | Open restaurants in the user's city that have at least one safe dish matching the filters; top 20 by rating |
| `get_menu` | `restaurant_id` | `restaurant_id, name, is_open, dishes[]` | Only dishes that are safe for this user |
| `add_to_cart` | `dish_id, quantity?` (default 1, -50..50) | cart | Adds units; a negative quantity removes units. One restaurant per cart |
| `view_cart` | none | cart | Items, subtotal, delivery fee, total, ETA, address, `over_budget` |
| `preview_order` | none | cart + `confirmation_id`, `requires_high_value_confirmation` | Revalidates everything and issues a 5-minute single-use confirmation |
| `place_order` | `confirmation_id` | `order_id, status, total, address, eta_minutes` | Places the order only for a valid confirmation |
| `track_order` | `order_id` | order status | Own orders only |
| `cancel_order` | `order_id` | order status | Allowed while `PLACED` or `ACCEPTED` |

An MCP client can call `place_order` itself after `preview_order`. The server can verify the confirmation but cannot prove a human approved it, so for orders at or under ₹2,000 and within budget an autonomous client is not stopped. Above ₹2,000, or over budget, the confirmation also needs the account holder's password through `/api/confirmations/approve`, which evaluator accounts (no password) cannot provide.

## Genie assistant
`POST /api/genie` runs a tool loop (at most 10 model calls per message, 120 seconds total, 60 seconds per model request):

1. The server stores any allergy, diet or budget the user stated in the message ([constraints](#safety-and-security-model)).
2. The Groq request is made with `stream: true`; text deltas are forwarded to the browser as they arrive (`delta` events), then a complete `text` event.
3. Tool calls are validated with the same zod schemas and run through `tools.ts`. Each produces a `tool` event that the page shows as a readable trace and uses to refresh the cart.
4. Genie has the 7 tools other than `place_order`. Only the on-screen Confirm button places an order.

Resilience (tested with mocked Groq responses and a fake model): retries on 429, 5xx and 400 with backoff (up to 4 tries), no retry on 401, network errors, malformed responses and interrupted streams become clean errors, a client disconnect or Stop cancels the model request and skips remaining tools, and a stream that fails before any text is retried once without streaming. Conversation history (last 10 turns) and saved preferences are passed to the model; history is kept in memory, per user, and lost on restart.

**Not verified:** every live Groq behaviour (real streaming format, tool-call quality, rate limits on the free tier).

### Hinglish and Hindi
- **Implemented in code and tested:** allergy, diet and budget statements in Roman Hinglish and Devanagari are parsed deterministically (for example `moongphali se allergy hai`, `bina paneer ke`, `kaju nahi chahiye`, `500 ke andar`, `जैन खाना चाहिए`, `500 रुपये से कम`) and enforced on every tool. Unrecognised negations err on the side of blocking.
- **Model-dependent, not verified:** quantities ("do biryani"), corrections ("paneer nahi, biryani do"), removals and clarifying questions depend on the model following the system prompt.
- `eval/hinglish.json` holds 30 Hinglish/Hindi cases for a live run.

## Safety and security model
| Control | How it works | Where |
|---|---|---|
| Diet rules | Veg: veg only. Eggetarian: veg and egg. Non-veg: all. Jain: veg **and** `jain_friendly` (Jain is never inferred from veg) | `safety.ts` |
| Allergens | Names are mapped to the dataset's seven (peanut, tree_nut, dairy, gluten, soy, egg, shellfish) through an ontology of synonyms (for example groundnut, kaju, prawn, lactose, doodh). `nut` covers peanut and tree nut | `safety.ts` |
| Unknown allergens | A name the dataset cannot verify (for example sesame) blocks **every** dish | `safety.ts` |
| Chat-stated limits | Allergies, diet and budget typed in chat are saved server-side and applied to every tool, including MCP. They can only tighten the profile; only the user can clear them | `constraints.ts` |
| Where rules run | Search, menu, add to cart, preview, place and group items all re-check | `commerce.ts`, `groups.ts` |
| Closed restaurants | Rejected when adding, previewing and placing | `commerce.ts` |
| Budget and ₹2,000 | Above ₹2,000 or the effective budget, the confirmation also needs the user's password (`/api/confirmations/approve`). No client flag counts as consent | `commerce.ts` |
| Confirmation | 5 minutes, single use (atomic update), bound to a hash of items, total, address, coordinates, diet, allergens and budget; any change invalidates it | `commerce.ts` |
| Prompt injection | Restaurant and dish descriptions are never selected into any output, so they cannot reach the model; tool results are labelled as data in the system prompt | `commerce.ts`, `agent.ts` |
| Authentication | Random 256-bit tokens stored as SHA-256 hashes, 7-day expiry, revoked on logout; passwords hashed with scrypt | `server.ts` |
| Isolation | Every query is scoped by the token's user; outsiders get "not found" | all |
| Rate limiting | Per IP per minute on POST requests and every `/mcp` request (in memory) | `server.ts` |
| Input validation | zod schemas for tools, explicit checks elsewhere, body size limit, supported cities only | `tools.ts`, `server.ts` |
| Concurrency | A per-user (and per-group) lock serialises cart changes and order placement; single instance only | `commerce.ts` |
| Web app | All text is inserted as text nodes (no HTML injection); CSP `default-src 'self'` | `web/app.js` |

Secrets are read from environment variables only. `.env`, databases, `data/` and `node_modules/` are in `.gitignore`.

Known security limits: evaluator tokens can be created without authentication (required by the contract; only rate-limited); the in-memory lock, history and rate limits assume one server instance; sessions are not rotated; the over-budget and group rules were designed here, not taken from an official specification.

## Ordering flow
```mermaid
sequenceDiagram
  participant U as User / client
  participant S as Server
  participant DB as Database
  U->>S: add_to_cart(dish)
  S->>DB: check diet, allergens, chat limits, open, city, one restaurant
  S-->>U: cart with totals
  U->>S: preview_order
  S->>DB: revalidate everything, store snapshot hash (5 min)
  S-->>U: cart + confirmation_id
  opt total over ₹2,000 or over budget
    U->>S: approve(confirmation_id, password)
    S->>DB: verify password, set approved_at
  end
  U->>S: place_order(confirmation_id)
  S->>DB: single atomic step: consume confirmation, create order, clear cart
  S-->>U: order PLACED
  U->>S: track_order
  S-->>U: status from elapsed time
```
- **Totals** are calculated by the server: item prices from the database, a delivery fee from `DELIVERY_FEE` (default ₹30), no other charges.
- **Lifecycle:** `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`, computed from time since placement in steps of `SIM_STEP_SECONDS` (default 30). There is no background worker. A cancelled order shows `CANCELLED`.
- **Cancellation** works while `PLACED` or `ACCEPTED`.
- **ETA** is preparation time plus straight-line travel at 20 km/h from the city centre (mean restaurant position) or from the user's saved `lat`/`lng`. Addresses are not geocoded; the fallback is documented, not hidden.

## Features
**Search and menus.** Restaurants by query, cuisine, maximum dish price, minimum rating and maximum ETA; dish search by name, price and cuisine; menus show only safe dishes with spice level, allergens, Jain flag and ETA.

**Group ordering.** The host creates a group for an open restaurant in their city and shares an invite link (valid 2 hours, stored as a hash). Members join with a display name, add and remove only their own dishes (each checked against **their own** diet, allergens and chat limits) and see everyone's items and shares. The delivery fee is split evenly between people with items, the remainder going to the host. Only the host can preview, close and place. Preview creates a confirmation bound to every member's items and limits; it needs the host's password if the total is over ₹2,000 or any member's share is over that member's budget. Restaurant closure, a changed member profile, expiry and closure are handled (tested). Outsiders and people who left get "not found". Not available through Genie chat or MCP.

**Voice.** On the Genie page, **Speak** uses the browser's speech recognition (English/Hinglish or Hindi). The transcript goes into the text box for editing; nothing is sent automatically. **Read replies aloud** speaks replies and an order summary that tells the user to press Confirm on screen. Voice cannot confirm an order. Permission errors and unsupported browsers (Chrome or Edge needed) are handled. Tested with a fake speech engine; manual steps are in `docs/VOICE_TEST_CHECKLIST.md`.

**Recommendations.** `GET /api/recommendations` returns up to 10 dishes (at most 2 per restaurant and per dish name) that pass the safety rules and fit the budget including the delivery fee, scored by rating, meal time in India time (breakfast, lunch, snacks, dinner, late night), saved preferences, dislikes, order history and, only when `WEATHER_API_KEY` is set and the service answers, current temperature or rain. Each item lists its reasons. Without a key, or when the service fails, weather is ignored and the response says so; weather is never guessed. Weather has only been tested with a mock.

**Saved preferences and notifications.** Preferences are free text the user adds and removes in Settings; they influence suggestions and are passed to Genie as data, never as permission to order. Notifications are generated from real order statuses and are not stored.

**Favourites, order details, bills.** Save restaurants; order details show items, totals, timeline and cancellation; Bills show item and delivery totals. No payment is processed.

## Frontend
A single-page app in `web/` using hash routes. The existing vanilla JavaScript frontend remains the primary application; separately extracted dashboard reference files are not part of the integrated application. A horizontal top navigation (no sidebar) hides when scrolling up and shows when scrolling down, and is always visible near the top. White background with coral accents; no blue. A cart panel and checkout (preview, optional password, Confirm button) are available everywhere.

| Page | State |
|---|---|
| Login / Signup (profile, allergens, budget) | Implemented |
| Dashboard (recommendations, restaurants) | Implemented |
| Genie (chat, streaming, tool trace, voice, clear chat limits) | Implemented; live model not verified |
| Explore (dish search and restaurants), Categories, Restaurants | Implemented; Categories is the restaurant finder with cuisine buttons, Explore adds dish search; restaurant details are the menu view |
| Group | Implemented |
| Favourites, History, Order details, Notifications, Bills | Implemented |
| Settings (profile, address, coordinates, diet, allergens, budget, saved preferences, log out) | Implemented |
| Support | Partial: two static answers, no contact form |
| Recipes | Not implemented (notice only) |

Gaps: no food images, no loading skeletons (plain text and browser alerts are used for many errors), nav is a scrolling row on small screens rather than a drawer, no notification preferences, password change or search shortcut.

## Testing
`npm test` runs the test suite in `test/`. Test counts can change as tests are added or updated; run `npm test` and `npm run typecheck` before reporting the current result. Dataset-dependent tests require the official dataset to be available locally.

| Kind | What | Real or mocked |
|---|---|---|
| Real embedded Postgres, real server, real dataset | `m1`, `mcp`, `safety`, `dishes`, `group`, `hidden` (15 scenarios), `hinglish-cases`, `recommend`, `web` | Real, no external services |
| Unit | Allergen and diet rules, Hinglish/Devanagari extraction, meal-time logic | No services |
| Mocked Groq | `groq.test.ts`: message conversion, 401 without retry, 429 retry, network error, malformed and interrupted responses | Mocked `fetch` |
| Fake model | `agent.test.ts`, `stream.test.ts`: streaming order, disconnect cancel, fallback, SSE parser | Scripted model |
| Mocked weather | `recommend.test.ts` | Mocked `fetch` |
| Browser (Playwright, Python, not in `npm test`) | `e2e/smoke.py`, `e2e/group.py`, `e2e/voice.py` (fake speech engine, needs `e2e/fake-server.ts`) | Real browser; no real microphone |
| Manual, once, not repeatable in CI | `npm run check:db` on local PostgreSQL 16; MCP Inspector CLI against a local server | Local only |

**Never run:** live Groq, Neon, Render, Vercel, OpenWeatherMap, a real microphone, Windows scripts. No Twilio integration exists.

Browser tests: `pip install playwright && playwright install chromium`, start the server, then `BASE=http://localhost:3000 python3 e2e/smoke.py` (also `group.py`). For voice: `PORT=3992 node --experimental-strip-types e2e/fake-server.ts`, then `BASE=http://localhost:3992 python3 e2e/voice.py`.

MCP Inspector: get a token with `curl -X POST localhost:3000/api/eval/token -d '{"diet":"veg","allergens":[],"city":"Pune","budget":500}'`, then `npx @modelcontextprotocol/inspector --cli http://localhost:3000/mcp --transport http --header "Authorization: Bearer <token>" --method tools/list`.

## Evaluation
`npm run eval` starts the real server on an in-memory database, runs each intent through `POST /api/genie` with Groq, and checks the resulting cart and events (diet, allergens including those said in chat, budget, preview before ordering, clarifying question, empty cart for refusals, injection, high-value handling). It reports success rate, constraint violations, average tool calls, latency and, if you set the price variables, estimated cost, and writes `eval/report.json`.

```bash
cp .env.example .env     # set GROQ_API_KEY (and optionally PRICE_IN_PER_MTOK, PRICE_OUT_PER_MTOK)
npm run eval                                   # the 40 official intents
INTENTS_FILE=eval/hinglish.json npm run eval   # the 30 Hinglish cases (Windows: set INTENTS_FILE=... first)
```
**No real evaluation has been run, so this repository contains no measured success rate, latency or cost.** The checks are heuristics: a clarifying question is detected by a question mark and refusals are judged only by the absence of violations. Read the transcripts before quoting numbers. Evaluation accounts cannot approve orders above ₹2,000 (no password); the evaluator only checks that Genie previews and asks.

## Deployment
**Current status: nothing is deployed and no live URL exists.**

- **Database (Neon or any PostgreSQL):** set `DATABASE_URL` in `.env`, run `npm run import`, then `npm run check:db`. Migrations run at server start. Not yet run against Neon.
- **Backend (Render):** `render.yaml` defines a Node web service (`npm ci --omit=dev`, `npm start`, health check `/health`, `TRUST_PROXY=1`, Node 22). Set `DATABASE_URL` and `GROQ_API_KEY` as secrets in Render. Untested.
- **Frontend (Vercel):** `web/vercel.json` rewrites `/api/*` and `/mcp` to the backend, but still contains the placeholder `YOUR-SERVICE.onrender.com`; replace it with your Render host before deploying the `web/` folder. The server also serves the web app itself, so Vercel is optional.
- Free hosting tiers may sleep or expire; check the plan covers your evaluation dates.

## Limitations and roadmap
**Known limitations:** the items marked Not implemented or Not verified above; addresses are not geocoded; one server instance only (in-memory rate limits, locks and chat history); order status is time-based; no payments; the evaluation heuristics are simple; Support page is minimal; group ordering is web-only.

**Roadmap, in order:** run and review the live Groq evaluation; Neon and Render/Vercel deployment and a live MCP check; recipes (needs a documented data source); food images with clear licensing; fix the Vercel placeholder; Hinglish quantity and correction tests with a real model; loading and error states; a licence (the owner must choose one).

## AI usage disclosure
This project was developed with AI assistance (Claude). At runtime, Genie sends the user's messages, tool results and saved preferences to Groq using the key you provide; do not enter data you are not willing to send to that service.
