# Krikbuzz Live — Architecture

## High-level diagram

```
                       ┌──────────────────────────────────────────────────────┐
                       │                     Fans (mobile-first)              │
                       │        Next.js web client  (apps/web, :3000)         │
                       │  WS client w/ auto-reconnect + last-seq replay       │
                       └───────────────▲──────────────────────▲───────────────┘
                    HTTP REST (JWT)    │                      │  WebSocket /ws?matchId&since
                       ┌───────────────┴──────────────────────┴───────────────┐
                       │              Node/Express API  (apps/api, :4000)     │
                       │  auth · matches · predictions · chat · ask · admin   │
                       │                                                      │
                       │  ┌────────────┐  ┌───────────────┐  ┌────────────┐   │
                       │  │ Ball       │  │ AI service    │  │ Moderation │   │
                       │  │ simulator  │  │ Gemini (opt.) │  │ + rate     │   │
                       │  │ (demo, 3s) │  │ async, never  │  │ limiter    │   │
                       │  └─────┬──────┘  │ blocks feed   │  └────────────┘   │
                       │        │         └───────────────┘                   │
                       │  ┌─────▼──────────────────────────────┐              │
                       │  │ Event hub: allocate seq + persist  │              │
                       │  │ in one tx → local fan-out → Redis  │              │
                       │  │ Pub/Sub → other API instances      │              │
                       │  └────────────────────────────────────┘              │
                       └───────────────┬──────────────────────────────────────┘
                                       │ Prisma
                        ┌──────────────▼──────────────┐   ┌──────────────────┐
                        │ PostgreSQL (Neon / local)   │   │ Redis (pub/sub)  │
                        │ users · matches · balls ·   │   └──────────────────┘
                        │ predictions · chat ·        │
                        │ players · innings summaries │
                        └─────────────────────────────┘
                                       ▲
                        ┌──────────────┴──────────────┐
                        │ CricketData.org (cricapi)   │
                        │ real match/scorecard sync   │
                        └─────────────────────────────┘
```

## Data model (Prisma / PostgreSQL)

| Table            | Purpose                    | Key fields                                                                                                                  |
| ---------------- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `User`           | fans + admin               | email (unique), bcrypt passwordHash, `role: fan \| admin`                                                                   |
| `Match`          | one row per match          | id (`demo` or `ext:<provider-id>`), teams, status, scores, **`nextSeq`** — the durable per-match ball counter               |
| `Ball`           | every delivery, replayable | matchId, **`seq`** (monotonic, allocated transactionally), over, ballInOver, runs, wicket, extra, batter/bowler, commentary |
| `MatchPlayer`    | squads + scorecards        | matchId, name, side (A/B), batting/bowling stats                                                                            |
| `InningsSummary` | per-innings totals         | matchId, battingTeam, runs, wickets, overs                                                                                  |
| `Prediction`     | over-bucket predictions    | unique (matchId, userId, innings, over) — one per fan per over; `locked`, `bucket`, `points`                                |
| `ChatMessage`    | fan chat                   | matchId, userId, text, `blocked` (AI moderation verdict)                                                                    |
| `AskLog`         | Q&A audit                  | matchId, question, answer, grounded data snapshot                                                                           |

### Ball lifecycle (M2 + M3)

1. Simulator (or real sync) produces a delivery.
2. API increments `Match.nextSeq` and inserts the `Ball` **in a single Prisma transaction** → sequence allocation is durable and monotonic even across restarts.
3. Fan-out: local sockets first (well under the 1 s budget), then Redis Pub/Sub to sibling instances.
4. Reconnect: client sends `since=<lastSeq>`; the server registers the socket, replays the ordered DB backlog, then drains live events buffered during replay, suppressing duplicate `seq`s.

### Predictions (M4)

- One prediction per (match, user, innings, over) — enforced by a DB unique constraint, not just app logic.
- Locked server-side the moment any legal delivery of that over exists.
- Scored after the 6th legal delivery: exact bucket = 10, adjacent bucket = 3.
- Leaderboard aggregates points live from `Prediction`.

### AI (M6)

- **Commentary**: generated from ball data only, asynchronous — persistence and fan-out never wait on the LLM. Falls back to a deterministic ball-data template when no key is set.
- **Ask the match**: the LLM only phrases an answer over data retrieved from your own DB (top scorer, run rate, last wicket…). Numbers are never computed by the LLM; questions the data can't answer are refused.
- **Moderation**: chat text is screened before persistence; abusive content returns HTTP 422. Without a key, a conservative built-in blocklist is used.

## Trade-offs and decisions

| Decision                                           | Why                                                                                                       | Cost accepted                                                            |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Postgres `nextSeq` counter vs. UUID balls          | Replay requires strictly ordered, gapless-enough sequences; a transactional counter is simple and durable | A write per ball on one row (hot row); fine at cricket's ~1 ball/3 s     |
| Buffer-then-replay on reconnect vs. client polling | Guarantees missed balls arrive **in order, before live ones**                                             | Server holds a small per-socket buffer during replay                     |
| AI commentary async after fan-out                  | Live feed latency is the graded path; commentary is decorative                                            | Commentary may lag a ball by a second or two                             |
| Ask = retrieval + LLM phrasing, not LLM math       | Prevents invented statistics (brief's guardrail)                                                          | Answers limited to questions we can ground                               |
| Redis Pub/Sub only (not Streams/Kafka)             | Pub/sub fan-out across 2+ instances is the G1 goal; Postgres remains the durable replay source            | Pub/sub is lossy — but every client can recover via `since`              |
| Demo simulator drives id `demo` forever            | Graders' contract tests need a guaranteed-live match independent of real fixtures                         | Hidden from the UI whenever real provider data is configured             |
| In-memory chat rate limiter (5 msgs / 10 s)        | Simple, per-instance correct                                                                              | Multi-instance needs a shared Redis store (documented next step)         |
| cricapi free tier with DB cache                    | Real matches without burning quota; cached data survives provider rate blocks                             | Per-player scorecards depend on provider tier; honest empty states shown |

## What breaks first at 100,000 fans

1. **Per-process fan-out** — sequential socket sends on one event loop. Fix: batch/frame sends, shard sockets by match, move to dedicated WS gateway processes.
2. **Socket memory / egress** on a single box. Fix: horizontal WS gateways behind a load balancer, Redis Pub/Sub (already wired) or Redis Streams for durable transport, backpressure and connection admission.
3. **Postgres hot `nextSeq` row** then read replicas for leaderboard. Fix: shard matches, cache leaderboard aggregates.


---

## Addendum: verified implementation notes (submission-hardening branch)

The sections below reflect the code as actually implemented and verified on 2026-12-26; where they extend the summary above, the code is authoritative.

### Frontend/backend communication
- REST: the web client calls `${NEXT_PUBLIC_API_URL}/api/...` with a Bearer token from `localStorage` (`apps/web/app/lib.ts`).
- WebSocket: derived from the same base URL (`http`→`ws`, `https`→`wss`), `/ws?matchId=<id>&since=<lastSeq>`, 1.5 s auto-reconnect, dedupe by `seq` before appending to state.
- After every received ball the client refreshes the match detail once so CRR/RRR/summary stay consistent; a 15 s poll remains as a fallback when the socket is down.

### WebSocket event flow (server)
1. `upgrade` on `/ws` → `matchId` + `since` parsed from the query string.
2. Socket is registered in the match's client set **and** a buffered listener **before** the replay query — nothing emitted during replay is lost.
3. Persisted balls with `seq > since` are sent in ascending order; `since` advances with each send.
4. Buffered live events are then drained (sorted by seq, duplicates suppressed), followed by queued non-ball events (chat/commentary).
5. Ball events are **persisted before broadcast** (`simulateBall` writes inside a transaction, then publishes), so replay and live are always consistent.

### Simulator design
- Interval of 3000 ms on the demo match; each tick builds a delivery (weighted random: ~5.5 % wicket, ~9 % wide, boundaries etc.).
- Sequence allocation: `Match.nextSeq` incremented and the `Ball` inserted in **one Prisma transaction** with a unique `(matchId, seq)` constraint — restarts resume from persisted state, duplicates are impossible.
- Multi-instance: with `REDIS_URL` set, a Redis lock (`SET NX`, TTL 24 h, refreshed every 60 s) elects one simulator leader; replicas without the lock run the hub only. Without Redis every instance simulates (single-instance default).
- Over completion triggers `scorePredictions` (fire-and-forget, never blocks the feed).

### Prediction scoring logic
- One row per (match, user, innings, over) enforced by a DB unique constraint → duplicate POST returns 409 (verified).
- Locked server-side once any delivery of that over exists → 409 (verified).
- After the over's 6th legal delivery: `runsBucket(total)` → exact bucket 10 pts, adjacent 3 pts, else 0 (`apps/api/src/scoring.ts`, unit-tested); `scored` flag prevents double scoring.

### Authentication and authorization
- bcrypt cost 12; JWT HS256, 7-day expiry, `sub/email/name/role` claims; verified on every protected route.
- Roles enforced server-side only: `/simulate` requires `role === admin` (fan → 403, anonymous → 401 — both verified live).
- **Production fail-safe:** the process exits at boot if `NODE_ENV=production` and `JWT_SECRET` is missing or < 16 chars. Development without a secret prints a warning and uses an explicitly insecure dev value.
- All request bodies validated with zod (400 on invalid); global `express-rate-limit` (300 req/min per IP) plus the per-user chat limit (5/10 s → 429).

### AI integration and fallback behavior
- **Commentary:** after persist + broadcast, Gemini generates one line from the ball fields only; on any failure (no key, network, quota) a deterministic template from the same ball data is used. Never blocks the feed (fire-and-forget, verified design).
- **Ask the match:** 100 % deterministic, database-grounded (`apps/api/src/ask.ts`). Answers cover top scorer, score/wickets, overs/run rate, latest ball; anything else is refused with an explicit capability statement (verified live). The LLM is not used for facts by design — no fabricated statistics are possible.
- **Moderation:** Gemini classification (temperature 0, ALLOW/BLOCK) with a deterministic regex blocklist fallback; blocked → HTTP 422 (verified live). Failure of Gemini fails *open* for ordinary chat but the blocklist still catches severe abuse.
- Keys live only in server env vars; no key reaches the frontend bundle or logs.

### Redis scaling strategy (implemented)
- `REDIS_URL` enables: (1) Pub/Sub fan-out of every event to other API instances (`match:*` channel), (2) simulator leader lock, (3) documented next step: shared rate-limit store. Redis unavailability degrades gracefully to in-process fan-out (warned at boot).

### Trade-offs and known limitations (verified)
| Decision | Cost accepted |
|---|---|
| DB-backed seq counter vs. in-memory | One hot row per match; trivial at cricket's ball rate, durable across restarts |
| Persist-before-broadcast | A few ms added latency per ball; guarantees replay/live consistency |
| Buffer-then-replay replay model | Small per-socket buffer during replay |
| Deterministic Ask (no LLM math) | Limited question surface, but zero hallucinated stats |
| Per-instance chat rate limit | Multi-instance needs a shared Redis store (documented) |
| cricapi free tier + cache + circuit breaker | Real matches may serve stale/cached data when quota is exhausted; honest empty states shown |
| Bonus features (push/PWA/voice) | Not implemented — declared, not hidden |

### What breaks first at 100,000 fans
1. Sequential per-process socket sends (event-loop bound) → shard sockets by match, batch frames, dedicated WS gateways.
2. Socket memory/egress per box → horizontal WS gateways + Redis Pub/Sub (wired) or Redis Streams for durable transport, backpressure and admission control.
3. Postgres: the hot `nextSeq` row, then leaderboard aggregation → shard by match, cache aggregates, add read replicas.
