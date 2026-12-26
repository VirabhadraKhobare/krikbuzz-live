# Krikbuzz Live

A mobile-first live cricket centre: sequenced, replayable WebSocket ball feed, JWT auth with server-side roles, over predictions with a live leaderboard, rate-limited + AI-moderated fan chat, grounded "Ask the match" Q&A, and AI ball commentary — driven by an always-live demo simulator plus real CricketData.org matches.

## Requirements

- Node.js 20+
- npm 10+
- A PostgreSQL database (local via Docker, or a hosted Neon URL)
- Optional: Redis (cross-instance fan-out) and a Gemini key (AI features; app works without both)

## Quick start

```bash
cp .env.example .env      # then fill DATABASE_URL, JWT_SECRET, ADMIN_PASSWORD
npm install
npm run db:generate --workspace @krikbuzz/api
npm run db:migrate --workspace @krikbuzz/api -- --name init
npm run db:seed --workspace @krikbuzz/api
npm run dev               # API :4000, web :3000
```

Open http://localhost:3000. The demo match id is `demo`; it produces at least one ball every 3 seconds, forever.

## Environment (`.env.example`)

| Var                                     | Purpose                                                                                             |
| --------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                          | PostgreSQL connection string                                                                        |
| `REDIS_URL`                             | optional; enables cross-instance WebSocket fan-out                                                  |
| `JWT_SECRET`                            | token signing — set a long random value                                                             |
| `PORT` / `WEB_ORIGIN`                   | API port / allowed web origin                                                                       |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD`        | seeds the admin account                                                                             |
| `GEMINI_API_KEY`, `GEMINI_MODEL`        | optional AI commentary/answers; without it, deterministic local fallbacks are used                  |
| `CRICKET_API_KEY`, `CRICKET_REFRESH_MS` | optional CricketData.org (cricapi) key for real matches; `CRICKET_SQUADS_PER_SYNC` tunes squad sync |

## Test logins

- **Fan** — sign up at `/` (Sign in → create account) with any email/password/name; signup always creates a `fan`.
- **Admin** — the credentials from `ADMIN_EMAIL` / `ADMIN_PASSWORD` (defaults `admin@krikbuzz.local` / the seeded dev password; development-only). Admin unlocks `POST /api/matches/:id/simulate`.

## Feature status

| Feature                                                                         | Status                                         |
| ------------------------------------------------------------------------------- | ---------------------------------------------- |
| M1 Auth + roles (fan/admin, enforced server-side)                               | ✅ done                                        |
| M2 Sequenced live feed + correct scoreboard (runs/wickets/legal overs/RUN rate) | ✅ done                                        |
| M3 WebSocket fan-out < 1 s + reconnect replay in order                          | ✅ done                                        |
| M4 Predictions: lock, one per fan/over, 10/3 scoring, live leaderboard          | ✅ done                                        |
| M5 Chat: realtime, 5 msgs / 10 s limit, AI moderation → HTTP 422                | ✅ done                                        |
| M6 AI: async ball commentary (never blocks feed) + grounded Ask the match       | ✅ done (deterministic fallback without a key) |
| M7 Responsive mobile UI, loading/empty/error states, a11y basics                | ✅ done                                        |
| G1 Multi-instance hub via Redis Pub/Sub                                         | ✅ wired (set `REDIS_URL`)                     |
| G2 AI innings summary with 3 highlights                                         | ✅ done                                        |
| Bonus: wicket push notifications / PWA offline / voice Ask                      | ❌ not done                                    |

Real-match note: with `CRICKET_API_KEY` set, real CricketData.org matches sync into the list and detail tabs; the free provider tier does not stream per-ball events, so real matches show honest empty states on the live feed while the demo match streams fully. The demo match is hidden from the UI whenever real data is configured but stays contract-compliant at `/api/matches/demo`.

## AI usage log

| When       | Tool                                               | Used for                                                                                                                                                              |
| ---------- | -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Throughout | CodeGPT (agentic coding assistant)                 | Scaffolding the monorepo, Express routes, Prisma schema, WebSocket hub with replay, simulator, prediction scoring, chat moderation/rate limit, Next.js UI             |
| Throughout | Gemini (via `GEMINI_API_KEY`, optional at runtime) | Per-ball commentary, "Ask the match" phrasing over retrieved DB facts, chat abuse moderation. All runtime AI is grounded in stored data; facts are never LLM-computed |

## API contract (exact endpoints)

- `GET /api/health` → `{"status":"ok"}`
- `POST /api/auth/signup` `{email,password,name}` · `POST /api/auth/login` `{email,password}` → `{token,user}`; Bearer token auth
- `GET /api/matches`
- `GET /api/matches/:id/balls?since=<seq>` → `{balls:[...]}` — every ball after seq, in order
- WebSocket `/ws?matchId=<id>&since=<seq>` — every ball is JSON `{type:"ball", ...seq}` with increasing integer `seq`
- `POST /api/matches/:id/predictions` `{innings,over,bucket}` — bucket `0-5`, `6-10`, `11+`
- `GET /api/matches/:id/leaderboard`
- `POST /api/matches/:id/chat` `{text}` (also `GET .../chat`)
- `POST /api/matches/:id/ask` `{question}` → `{answer}`
- `POST /api/matches/:id/simulate` — admin Bearer token only

## Tests

```bash
npm run test   # contract tests + unit tests (auth, scoring, replay ordering)
```

## Reconnect and ordering

The browser retains its last received `seq` and reconnects with `since`. The server registers the socket, sends the ordered database replay first, then drains buffered live events while suppressing duplicate sequences. `Match.nextSeq` is incremented transactionally with each ball insert, so sequences are durable and monotonic.

## Security and production checklist

- Signup always assigns `fan`; admin is only provisioned by seed/environment. Role checks are server-side.
- bcrypt password hashing, signed JWTs, CORS restricted via `WEB_ORIGIN`.
- Chat rate limit is per-instance; for production use a shared Redis store.
- Set a strong `JWT_SECRET`, enable TLS, rotate admin credentials, and add observability/backups before public deployment. `.env` files are git-ignored and were never committed.

See **ARCHITECTURE.md** for the diagram, data model, trade-offs, and the "what breaks first at 100k fans" analysis.
