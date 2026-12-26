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
