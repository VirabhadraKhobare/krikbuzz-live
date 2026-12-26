# Krikbuzz Live

A mobile-first live cricket centre: sequenced, replayable WebSocket ball feed, JWT auth with server-side roles, over predictions with a live leaderboard, rate-limited + AI-moderated fan chat, grounded "Ask the match" Q&A, and AI ball commentary — driven by an always-live demo simulator plus real CricketData.org matches.

## 1. Project overview

Fans open one screen during a match: a live scoreboard that updates under a second, ball-by-ball commentary, over predictions with a leaderboard, moderated fan chat and a database-grounded "Ask the match". A built-in simulator keeps a demo match (`id: demo`) alive forever — one ball at least every 3 seconds — so the realtime pipeline can be demonstrated and graded at any time, with or without a cricket-data provider key.

## 2. Features

- Signup/login with bcrypt + JWT; `fan`/`admin` roles enforced server-side
- Every delivery persisted with a monotonic per-match `seq`; correct scoreboard (runs, wickets, legal-ball overs, CRR/RRR)
- WebSocket `/ws?matchId=<id>&since=<seq>` fan-out + ordered reconnect replay
- Over-run predictions (`0-5`, `6-10`, `11+`), locked when the over starts, scored 10/3/0, live leaderboard
- Fan chat: 5 messages / 10 s per user, AI moderation (HTTP 422 on abuse), deterministic blocklist fallback
- AI ball commentary (async, never blocks the feed) + grounded Ask-the-match (refuses what data can't answer)
- Responsive dark mobile-first UI with loading/empty/error/disconnected states

## 3. Technology stack

| Layer    | Tech                                                                   |
| -------- | ---------------------------------------------------------------------- |
| Frontend | Next.js 15 (App Router), React 19, TypeScript, plain CSS design system |
| Backend  | Node.js, Express, TypeScript                                           |
| Database | PostgreSQL + Prisma ORM                                                |
| Auth     | JWT (`jsonwebtoken`) + bcrypt (`bcryptjs`)                             |
| Realtime | Native WebSockets (`ws`); Redis Pub/Sub for multi-instance fan-out     |
| AI       | Gemini REST API with deterministic fallbacks                           |
| Testing  | Vitest (unit) + scripted end-to-end smoke tests                        |
| Infra    | Docker Compose (Postgres 16 + Redis 7)                                 |

## 4. Architecture overview

See **[ARCHITECTURE.md](./ARCHITECTURE.md)** for the diagram, entity relationships, WebSocket event flow, simulator design and trade-offs.

## 5. Requirements and prerequisites

- Node.js 20+ (tested on 22)
- npm 10+
- PostgreSQL 16 (local via Docker, or a hosted provider such as Neon/Supabase)
- Optional: Redis (only needed when running multiple API instances), Gemini API key, CricketData.org key

## 6. Setup on Windows PowerShell

```powershell
git clone https://github.com/VirabhadraKhobare/krikbuzz-live.git
cd krikbuzz-live

# environment
Copy-Item .env.example apps\api\.env
notepad apps\api\.env        # set DATABASE_URL, JWT_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD

npm install
npm run db:generate --workspace @krikbuzz/api
npm run db:migrate  --workspace @krikbuzz/api -- --name init
npm run db:seed     --workspace @krikbuzz/api
npm run dev                # API on :4000, web on :3000
```

Open http://localhost:3000. API health: http://localhost:4000/api/health → `{"status":"ok"}`.

## 7. Docker setup (database + Redis only)

```powershell
docker compose up -d        # postgres :5432, redis :6379
```

`POSTGRES_PASSWORD` must be set in the environment or in `apps/api/.env` (compose refuses to start with a default password). The app itself runs on the host with `npm run dev`; this keeps the development loop fast on Windows.

## 8–10. Environment variables, `.env.example`, migrations & seed

Copy `.env.example` → `apps/api/.env` (root `.env.example` documents every variable):

| Var                                                                | Required    | Purpose                                                                                              |
| ------------------------------------------------------------------ | ----------- | ---------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                                                     | yes         | PostgreSQL connection string (local Docker or Neon/Supabase pooled URL)                              |
| `JWT_SECRET`                                                       | yes in prod | Token signing key; **the API exits at boot in production if it is missing or shorter than 16 chars** |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD`                                   | yes         | Seeds/updates the admin account (idempotent on re-run)                                               |
| `WEB_ORIGIN`                                                       | no          | CORS allow-list (comma-separated), default `http://localhost:3000`                                   |
| `PORT`                                                             | no          | API port, default 4000                                                                               |
| `REDIS_URL`                                                        | no          | Enables cross-instance WS fan-out + simulator leader lock                                            |
| `GEMINI_API_KEY`, `GEMINI_MODEL`                                   | no          | AI commentary/answers/moderation; deterministic fallbacks without it                                 |
| `CRICKET_API_KEY`, `CRICKET_REFRESH_MS`, `CRICKET_SQUADS_PER_SYNC` | no          | CricketData.org real-match sync (free tier: 100 hits/day)                                            |

Migration and seed (repeatable — safe to run again at any time):

```powershell
npm run db:generate --workspace @krikbuzz/api   # prisma generate
npm run db:migrate  --workspace @krikbuzz/api -- --name init
npm run db:seed     --workspace @krikbuzz/api   # idempotent upserts
```

## 11. Development commands

```powershell
npm run dev        # API + web concurrently
npm run build      # tsc (API) + next build (web)
npm run test       # vitest unit tests (scoring, predictions, Ask grounding)
npm run dev:api    # API only
npm run dev:web    # web only
```

## 12. Test commands

```powershell
npm run test                                   # 20 unit tests
powershell -ExecutionPolicy Bypass -File scripts\smoke-ws.ps1   # WS replay smoke test (API must be running)
```

The unit suite covers: overs display, wide/no-ball/bye handling, wicket counting, prediction bucket boundaries and 10/3/0 scoring, and Ask-the-match grounding/refusal. Authentication, roles, rate limits, moderation (422), duplicate predictions (409) and WebSocket replay were verified end-to-end against a running server (see "Verification log" below).

## 13. API endpoints (exact contract)

| Endpoint                                 | Notes                                                                                   |
| ---------------------------------------- | --------------------------------------------------------------------------------------- | -------- | ---------------------------------------------------------------------- |
| `GET /api/health`                        | → `{"status":"ok"}`                                                                     |
| `POST /api/auth/signup`                  | `{email,password,name}` → `{token,user}`; always role `fan`; 400 invalid, 409 duplicate |
| `POST /api/auth/login`                   | `{email,password}` → `{token,user}`; 401 on bad credentials                             |
| `GET /api/auth/me`                       | Bearer token → current user                                                             |
| `GET /api/matches`                       | `?status=LIVE                                                                           | UPCOMING | COMPLETED&series=...`; demo hidden from list when real data configured |
| `GET /api/matches/:id`                   | detail + live summary + commentary                                                      |
| `GET /api/matches/:id/balls?since=<seq>` | → `{balls:[...]}` ordered by `seq`, only `seq > since`                                  |
| `POST /api/matches/:id/predictions`      | Bearer; `{innings,over,bucket}` buckets `0-5`/`6-10`/`11+`; 409 locked or duplicate     |
| `GET /api/matches/:id/leaderboard`       | aggregated points, top 50                                                               |
| `POST /api/matches/:id/chat`             | Bearer; `{text}` 1–500 chars; 422 moderated; 429 rate limit (5/10 s)                    |
| `GET /api/matches/:id/chat`              | last 50 messages                                                                        |
| `POST /api/matches/:id/ask`              | `{question}` → `{answer}`; grounded in DB, refuses unsupported questions                |
| `POST /api/matches/:id/simulate`         | **admin Bearer only**; generates one delivery (403 for fans)                            |

Errors are JSON `{ "error": "..." }` with appropriate status codes; request bodies are validated with zod.

## 14. WebSocket

Connect: `ws://localhost:4000/ws?matchId=demo&since=<lastSeq>`

- Every ball: `{ "type": "ball", "seq": <int>, "matchId": "...", "ball": {...} }` — `seq` strictly increasing
- Also emits `{type:"chat"}` and async `{type:"commentary"}` events
- Replay: server sends all persisted balls with `seq > since` in order first, then buffered live events, suppressing duplicates — a reconnecting fan never misses or reorders a ball
- Auto-reconnect (1.5 s backoff) is built into the web client

## 15. Demo match

`GET /api/matches/demo` — a T20 between _Mumbai Mavericks_ and _Delhi Dynamos_. The simulator inserts ≥1 ball every 3 s forever, allocating `seq` transactionally from `Match.nextSeq` (durable across restarts — it resumes from persisted state). Predictions, chat, leaderboard and Ask all work on it. With multiple API instances + Redis, only the lock holder simulates (no duplicate balls).

## 16. Test logins (verified working)

| Role  | Email                  | Password                                     | Set via                                   |
| ----- | ---------------------- | -------------------------------------------- | ----------------------------------------- |
| Admin | `admin@krikbuzz.local` | value of `ADMIN_PASSWORD` in `apps/api/.env` | seed (updates role+password on every run) |
| Fan   | any                    | any (≥8 chars)                               | signup form or `POST /api/auth/signup`    |

No default passwords are committed; each deployment sets its own admin password.

## 17. Deployment

- **Frontend (Vercel):** import the repo, root directory `apps/web`, set `NEXT_PUBLIC_API_URL` to the API URL. Free tier: serverless, no sleeping issues.
- **API (Render/Railway/Fly):** Node service, root `apps/api`, build `npm install && npm run build`, start `npm run start` (runs `node dist/index.js`), health check `/api/health`. Set all env vars from the table above with `NODE_ENV=production`. Free tiers sleep after idle — first request after a nap is slow, and the demo simulator pauses while asleep.
- **Database:** Neon/Supabase pooled connection string in `DATABASE_URL`; run `prisma migrate deploy` once against it (or `npm run db:migrate`).
- **WebSocket URL:** same host as the API (`wss://…` behind TLS); the client derives it from `NEXT_PUBLIC_API_URL` automatically.
- Not currently deployed by the author — deployment status is intentionally not claimed.

## 18. Known limitations

- cricapi free tier (100 hits/day) rate-limits; real matches serve from the PostgreSQL cache with a circuit breaker, and per-player scorecards exist only where the provider supplies them (honest empty states otherwise)
- Real provider matches don't stream per-ball events on the free tier — the demo match is the realtime showcase
- Chat rate limiter and moderation verdict cache are per-instance; use a shared Redis store for multi-instance production
- Simulator leader election requires Redis; single-instance deployments always simulate
- Bonus items (push notifications, PWA offline, voice Ask) are not implemented

## 19. Feature completion checklist

| Requirement                                           | Status                                 |
| ----------------------------------------------------- | -------------------------------------- |
| M1 Auth + roles, server-side enforcement              | ✅                                     |
| M2 Sequenced feed + correct scoreboard                | ✅                                     |
| M3 WS fan-out < 1 s + ordered replay                  | ✅ (verified: replay 996→999 in order) |
| M4 Predictions lock/unique/10-3 scoring + leaderboard | ✅ (verified: 409 on duplicate)        |
| M5 Chat realtime + 5/10 s limit + moderation 422      | ✅ (verified live)                     |
| M6 Async AI commentary + grounded Ask + refusals      | ✅ (verified live)                     |
| M7 Responsive UI, loading/empty/error states, a11y    | ✅                                     |
| G1 Redis Pub/Sub multi-instance                       | ✅ wired                               |
| G2 AI innings summary                                 | ✅                                     |
| Bonus (push/PWA/voice)                                | ❌                                     |

## 20. AI usage disclosure

- **Build-time:** CodeGPT (agentic coding assistant) scaffolds, refactors, tests and documents this repo; all output reviewed by the author.
- **Run-time (optional, `GEMINI_API_KEY`):** ball commentary generation, chat abuse classification, phrasing of Ask-the-match answers over facts retrieved from PostgreSQL. Facts are always computed by application code from stored ball data — the LLM never invents numbers, and Ask refuses questions the data cannot support. Without a key everything falls back to deterministic templates/blocklists.

## Verification log (2026-12-26, local run)

```
npm run test               → 20/20 passed
npm run build              → API tsc clean + Next.js build clean
prisma generate/migrate    → clean; migrate status: up to date
npm run db:seed            → repeatable (run twice consecutively, no errors)
GET  /api/health           → {"status":"ok"}
POST /api/auth/signup      → 201, role=fan
POST /api/auth/login       → fan + admin both OK; bad password → 401
POST .../simulate as fan   → 403; as admin → 200
POST .../chat abusive text → 422; 6th msg in 10 s → 429; no token → 401
POST .../predictions dup   → 409
POST .../ask top scorer    → grounded answer; nonsense question → refusal
WS   /ws?since=995         → replayed 996,997,998,999 in order
```

See **ARCHITECTURE.md** for the diagram, data model, trade-offs and the "what breaks first at 100k fans" analysis.
