# Krikbuzz Live

A mobile-first live cricket centre with a persistent demo simulator, sequenced replayable WebSocket feed, JWT auth and roles, over predictions, leaderboard, moderated fan chat, and data-grounded match Q&A.

## Requirements
- Node.js 20+
- Docker + Docker Compose
- npm 10+

## Quick start
```bash
cp .env.example .env
# Change JWT_SECRET and ADMIN_PASSWORD before exposing this service.
docker compose up -d
npm install
npm run db:generate --workspace @krikbuzz/api
npm run db:migrate --workspace @krikbuzz/api -- --name init
npm run db:seed --workspace @krikbuzz/api
npm run dev
```
Open http://localhost:3000. API is at http://localhost:4000. Demo match id is `demo`; it creates a ball every three seconds. The admin credentials are `ADMIN_EMAIL` / `ADMIN_PASSWORD` from `.env` (defaults are development-only).

## Environment
See `.env.example`. `GEMINI_API_KEY` is optional. Without it, commentary uses a deterministic ball-data template, chat uses a conservative built-in blocklist, and Ask the Match uses deterministic database-backed answers. Gemini commentary is asynchronous and never blocks persistence or fan-out. Q&A deliberately does not use an LLM to calculate facts.

## API contract
- `GET /api/health`
- `POST /api/auth/signup` `{email,password,name}`; `POST /api/auth/login` `{email,password}`
- `GET /api/matches`
- `GET /api/matches/:id/balls?since=<seq>` returns ordered balls with `seq > since`
- WebSocket `ws://localhost:4000/ws?matchId=demo&since=<seq>` sends `{type:"ball",matchId,ball:{seq,...}}` and asynchronous commentary updates
- `POST /api/matches/:id/predictions` `{innings,over,bucket}` (Bearer auth)
- `GET /api/matches/:id/leaderboard`
- `POST /api/matches/:id/chat` `{text}` (Bearer auth); `GET /api/matches/:id/chat`
- `POST /api/matches/:id/ask` `{question}`
- `POST /api/matches/:id/simulate` (admin Bearer token only)

## Reconnect and ordering
The browser retains its last received sequence and reconnects with `since`. The server registers the socket before querying the persisted backlog; events arriving during replay are buffered. It sends the ordered database replay first, then drains buffered live events while suppressing sequence duplicates. The database's per-match `nextSeq` counter is incremented transactionally with each ball insert, so sequence allocation is durable and monotonic.

## Predictions
A fan can create one unique prediction for each match/user/innings/over. Requests are rejected once a delivery in that over exists. After the sixth legal delivery, predictions for that over are scored: 10 for exact bucket, 3 for an adjacent bucket, 0 otherwise.

## Scaling notes
Redis Pub/Sub is wired for cross-instance event distribution. Run one simulator leader only (or add a Redis distributed lock / dedicated worker lease) when deploying multiple API replicas; otherwise each replica's local simulator would create duplicate deliveries. For 100k concurrent fans, first bottlenecks are socket memory/egress and per-process fan-out; deploy stateless WebSocket gateways, shard by match, use Redis Streams or Kafka for durable event transport, add backpressure and connection admission, and horizontally scale Postgres read replicas/cache leaderboard aggregates. Pub/Sub alone is not durable, so Postgres remains the replay source of truth.

## Security and production checklist
- Signup always assigns `fan`; admin is only provisioned by seed/environment.
- Passwords use bcrypt; tokens are signed JWTs; role checks are server-side.
- Chat enforces 5 messages per 10 seconds per user/match and returns 422 for blocked content. For production, use a shared Redis rate-limit store and a stronger moderation provider/policy.
- Set a strong `JWT_SECRET`, restrict `WEB_ORIGIN`, enable TLS, rotate admin credentials, and add observability/backups before public deployment.
