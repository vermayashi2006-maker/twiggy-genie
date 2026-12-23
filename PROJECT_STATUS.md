# Status
COMPLETE (verified): M1, M2, M3, M5, migrations, headers/CORS, favourites, preferences, dish search, order details, notifications, token streaming path (fake model + browser), Hinglish allergen/diet/budget extraction, **group ordering** (test/group.test.ts: 2 tests; two-browser e2e/group.py PASS), Groq failure handling with mocked responses (401 no retry, 429 retry, network, malformed, interrupted stream, missing key).
COMPLETE (local PostgreSQL 16, not Neon): `npm run check:db`; MCP Inspector CLI run of all 8 tools.
COMPLETE (verified with a fake speech engine): voice UI (e2e/voice.py: transcript review, no auto-send, edited text sent, spoken replies, permission denial, unsupported browser); Devanagari allergy/diet/budget extraction (test/hinglish.test.ts). UNVERIFIED: real microphone and real speech recognition accuracy (docs/VOICE_TEST_CHECKLIST.md), voice-driven cart/tracking with a live model.
COMPLETE (verified): recommendations (test/recommend.test.ts; weather only with mocked service); 30 Hinglish cases in eval/hinglish.json (deterministic parts tested; model behaviour NOT RUN); 15 hidden-test-style scenarios (test/hidden.test.ts) all pass.
Tests: type check OK; 50 pass, 0 fail, 0 skipped (embedded Postgres); e2e/smoke.py PASS; e2e/group.py PASS.
Fixed this session: page render race (older render could overwrite a newer page).
UNVERIFIED: live Groq (streaming, tools, eval), Neon, Render, Vercel, Windows .bat files, Hinglish quantities/corrections with a real model.
MISSING: recipes, food images, Vercel URL placeholder (still YOUR-SERVICE; needs a generator script), LICENSE (owner choice), final ZIP. twiggy-genie-final.zip in outputs is STALE.
Group ordering limits: not yet exposed through Genie chat/MCP; host's address is used; invite works for users in the restaurant's city only; in-memory lock means single instance.
Next order: recipes, images, Vercel config script, final checks, then ZIP.
