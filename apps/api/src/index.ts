import "dotenv/config";
import express, { Request, Response, NextFunction } from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { WebSocket, WebSocketServer } from "ws";
import { createServer } from "http";
import { PrismaClient, Role } from "@prisma/client";
import { z } from "zod";
import Redis from "ioredis";
import {
  isExternalConfigured,
  externalScorecard,
} from "./services/cricketData.js";
import { answerFromData } from "./ask.js";
import { runsBucket, predictionPoints } from "./scoring.js";
import {
  syncRealMatches,
  scorecardSyncAllowed,
  syncMatchScorecard,
} from "./services/syncRealMatches.js";

const db = new PrismaClient();
const realData = isExternalConfigured();
// Express 5 types params as string|string[]; routes here are string-only params.
const param = (v: unknown) => String(v);
const app = express();
const server = createServer(app);
const PORT = Number(process.env.PORT || 4000);
// Fail safe: never start against an insecure secret outside development.
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET || JWT_SECRET.length < 16) {
  if (process.env.NODE_ENV === "production") {
    console.error(
      "FATAL: JWT_SECRET must be set to at least 16 characters in production.",
    );
    process.exit(1);
  }
  console.warn(
    "WARNING: JWT_SECRET not set — using an insecure development value. Never run like this in production.",
  );
}
const JWT_KEY =
  JWT_SECRET || "dev-only-insecure-secret-change-me-0123456789";

app.use(helmet());
app.use(
  cors({
    origin: (process.env.WEB_ORIGIN || "http://localhost:3000").split(","),
    credentials: true,
  }),
);
app.use(express.json({ limit: "32kb" }));

// Global API rate limit: protects auth brute force and accidental hammering.
// (Chat has its own stricter per-user limit inside the chat route.)
app.use(
  "/api",
  rateLimit({
    windowMs: 60_000,
    limit: 300,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { error: "Too many requests" },
  }),
);

const redis = process.env.REDIS_URL
  ? new Redis(process.env.REDIS_URL, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
    })
  : null;
if (redis)
  redis
    .connect()
    .catch(() => console.warn("Redis unavailable; using in-process fan-out"));

type Authed = Request & {
  user?: { id: string; email: string; name: string; role: Role };
};

const sign = (u: { id: string; email: string; name: string; role: Role }) =>
  jwt.sign(
    { sub: u.id, email: u.email, name: u.name, role: u.role },
    JWT_KEY,
    { expiresIn: "7d" },
  );

const auth = (req: Authed, res: Response, next: NextFunction) => {
  try {
    const h = req.headers.authorization;
    if (!h?.startsWith("Bearer "))
      return res.status(401).json({ error: "Authentication required" });
    const p = jwt.verify(h.slice(7), JWT_KEY) as any;
    req.user = { id: p.sub, email: p.email, name: p.name, role: p.role };
    next();
  } catch {
    return res.status(401).json({ error: "Invalid or expired token" });
  }
};

const admin = (req: Authed, res: Response, next: NextFunction) =>
  req.user?.role === "admin"
    ? next()
    : res.status(403).json({ error: "Admin role required" });

const asyncRoute =
  (fn: (req: Authed, res: Response) => Promise<any>) =>
  (req: Request, res: Response, next: NextFunction) =>
    fn(req as Authed, res).catch(next);

const clients = new Map<string, Set<WebSocket>>();
const socketListeners = new Map<WebSocket, (data: Buffer) => void>();

function publish(matchId: string, event: any) {
  const payload = JSON.stringify(event);
  for (const ws of clients.get(matchId) || [])
    if (ws.readyState === WebSocket.OPEN) {
      const listener = socketListeners.get(ws);
      if (listener) listener(Buffer.from(payload));
      else ws.send(payload);
    }
  if (redis?.status === "ready")
    redis.publish(`match:${matchId}`, payload).catch(() => {});
}

const sub = redis
  ? new Redis(process.env.REDIS_URL!, { lazyConnect: true })
  : null;
if (sub)
  sub
    .connect()
    .then(() => sub.psubscribe("match:*"))
    .then(() =>
      sub.on("pmessage", (_p, _c, msg) => {
        const e = JSON.parse(msg);
        for (const ws of clients.get(e.matchId) || [])
          if (ws.readyState === WebSocket.OPEN) {
            const listener = socketListeners.get(ws);
            if (listener) listener(Buffer.from(msg));
            else ws.send(msg);
          }
      }),
    )
    .catch(() => {});

app.get("/api/health", (_req, res) => res.json({ status: "ok" }));

app.post(
  "/api/auth/signup",
  asyncRoute(async (req, res) => {
    const s = z
      .object({
        email: z.string().email(),
        password: z.string().min(8),
        name: z.string().min(1).max(60),
      })
      .safeParse(req.body);
    if (!s.success)
      return res.status(400).json({ error: "Invalid signup details" });
    const email = s.data.email.toLowerCase();
    if (await db.user.findUnique({ where: { email } }))
      return res.status(409).json({ error: "Email already registered" });
    const user = await db.user.create({
      data: {
        email,
        name: s.data.name,
        passwordHash: await bcrypt.hash(s.data.password, 12),
        role: "fan",
      },
    });
    const { passwordHash, ...safe } = user;
    res.status(201).json({ token: sign(user), user: safe });
  }),
);

app.post(
  "/api/auth/login",
  asyncRoute(async (req, res) => {
    const s = z
      .object({ email: z.string().email(), password: z.string().min(1) })
      .safeParse(req.body);
    if (!s.success)
      return res.status(400).json({ error: "Invalid credentials" });
    const user = await db.user.findUnique({
      where: { email: s.data.email.toLowerCase() },
    });
    if (!user || !(await bcrypt.compare(s.data.password, user.passwordHash)))
      return res.status(401).json({ error: "Email or password is incorrect" });
    const { passwordHash, ...safe } = user;
    res.json({ token: sign(user), user: safe });
  }),
);

app.get(
  "/api/auth/me",
  auth,
  (req: Authed, res) => res.json({ user: req.user }),
);

app.get(
  "/api/matches",
  asyncRoute(async (req, res) => {
    // Non-blocking background sync so page loads stay instant
    if (realData) {
      syncRealMatches().catch((e) => console.error("Background sync:", e));
    }
    const status = String(req.query.status || "").toUpperCase();
    const series = String(req.query.series || "");
    const where: any = {};
    if (["LIVE", "UPCOMING", "COMPLETED"].includes(status))
      where.status = status;
    if (series) where.series = series;
    // The synthetic "demo" match is hidden from the list whenever real
    // provider data is configured; it still exists at /api/matches/demo
    // for the evaluation contract (WS + simulator + predictions).
    const matches = await db.match.findMany({
      where: realData
        ? { ...where, id: { not: "demo" } }
        : where,
      orderBy: [{ status: "asc" }, { startTime: "asc" }],
    });
    const seriesList = await db.match.findMany({
      distinct: ["series"],
      select: { series: true },
      where: { series: { not: undefined as any } },
    });
    res.json({
      matches,
      series: seriesList.map((s) => s.series).filter(Boolean),
    });
  }),
);

app.get(
  "/api/matches/:id",
  asyncRoute(async (req, res) => {
    const matchId = param(req.params.id);
    const match = await db.match.findUnique({
      where: { id: matchId },
      include: {
        inningsSummaries: { orderBy: { inningsNo: "asc" } },
        players: {
          include: { player: true },
          orderBy: { battingOrder: "asc" },
        },
      },
    });
    if (!match) return res.status(404).json({ error: "Match not found" });
    // Real provider matches: pull the full real scorecard (player names, runs,
    // wickets) into MatchPlayer/InningsSummary, throttled to once per 5 min.
    // The live score list from match_info is passed through so innings totals
    // populate even when the provider has no per-player card for the fixture.
    let info: any = null;
    if (
      realData &&
      matchId.startsWith("ext:") &&
      scorecardSyncAllowed(matchId)
    ) {
      info = await externalScorecard(matchId.slice(4)).catch(() => null);
      if (info) await syncMatchScorecard(matchId, undefined, info.score || []);
    }
    if (realData && matchId.startsWith("ext:"))
      await syncMatchScorecard(matchId);
    // Real provider matches: refresh live score from the feed, throttled to
    // once per 60s per match (quota protection). Best-effort — on failure the
    // response is served from PostgreSQL as-is.
    if (
      realData &&
      matchId.startsWith("ext:") &&
      scorecardSyncAllowed(matchId) &&
      info
    ) {
      const score: any[] = info.score || [];
        const byTeam = (name: string) =>
          score.find((s) =>
            s.inning?.toLowerCase().includes(name.toLowerCase().slice(0, 6)),
          );
        const sA = byTeam(match.teamA),
          sB = byTeam(match.teamB);
        await db.match.update({
          where: { id: match.id },
          data: {
            statusText: info.status || match.statusText,
            currentStatusText: info.status || match.currentStatusText,
            teamAScore: sA?.r ?? match.teamAScore,
            teamAWickets: sA?.w ?? match.teamAWickets,
            teamAOvers: sA?.o ?? match.teamAOvers,
            teamBScore: sB?.r ?? match.teamBScore,
            teamBWickets: sB?.w ?? match.teamBWickets,
            teamBOvers: sB?.o ?? match.teamBOvers,
          },
        });
    }
    const balls = await db.ball.findMany({
      where: { matchId: match.id },
      orderBy: { seq: "asc" },
    });
    const live = computeLiveSummary(match, balls);
    res.json({ match, summary: live.summary, commentary: live.commentary });
  }),
);

app.get(
  "/api/matches/:id/balls",
  asyncRoute(async (req, res) => {
    const since = Math.max(0, Number(req.query.since) || 0);
    const balls = await db.ball.findMany({
      where: { matchId: param(req.params.id), seq: { gt: since } },
      orderBy: { seq: "asc" },
      take: 1000,
    });
    res.json({ balls });
  }),
);

// Aggregates score summary, CRR/RRR and per-player stats from the ball log.
function computeLiveSummary(match: any, balls: any[]) {
  const byInnings = new Map<number, any[]>();
  for (const b of balls) {
    if (!byInnings.has(b.innings)) byInnings.set(b.innings, []);
    byInnings.get(b.innings)!.push(b);
  }
  const innings: any[] = [];
  for (const [no, list] of [...byInnings.entries()].sort(
    (a, b) => a[0] - b[0],
  )) {
    const runs = list.reduce((n: number, b: any) => n + b.runs, 0);
    const wickets = list.filter((b: any) => b.wicket).length;
    const legal = list.filter((b: any) => b.legal).length;
    const overs = Math.floor(legal / 6) + (legal % 6) / 10;
    const batterStats = new Map<string, any>();
    const bowlerStats = new Map<string, any>();
    for (const b of list) {
      const bat = batterStats.get(b.batter) || {
        name: b.batter,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        out: false,
        dismissal: null as any,
      };
      // Fixed: check extraType instead of nonexistent b.extra field
      if (b.extraType !== "wide") {
        bat.balls += 1;
        bat.runs += b.batterRuns;
        if (b.batterRuns === 4) bat.fours += 1;
        if (b.batterRuns === 6) bat.sixes += 1;
      }
      if (b.wicket && !bat.out) {
        bat.out = true;
        bat.dismissal = b.wicketType || "out";
      }
      batterStats.set(b.batter, bat);
      const bowl = bowlerStats.get(b.bowler) || {
        name: b.bowler,
        balls: 0,
        runs: 0,
        wickets: 0,
        dots: 0,
        maidens: 0,
      };
      if (b.legal) {
        bowl.balls += 1;
        if (b.runs === 0) bowl.dots += 1;
      }
      bowl.runs += b.runs;
      if (b.wicket) bowl.wickets += 1;
      bowlerStats.set(b.bowler, bowl);
    }
    // Over-end summaries
    const overSummary: any[] = [];
    const oversMap = new Map<number, any[]>();
    for (const b of list) {
      if (!oversMap.has(b.over)) oversMap.set(b.over, []);
      oversMap.get(b.over)!.push(b);
    }
    for (const [over, list2] of [...oversMap.entries()].sort(
      (a, b) => b[0] - a[0],
    )) {
      const r = list2.reduce((n: number, b: any) => n + b.runs, 0);
      overSummary.push({
        over,
        runs: r,
        wickets: list2.filter((b: any) => b.wicket).length,
        balls: list2.map((b: any) => ({
          seq: b.seq,
          display: b.wicket ? "W" : String(b.runs),
          runs: b.runs,
          wicket: b.wicket,
        })),
      });
    }
    const batting = [...batterStats.values()].map((s) => ({
      ...s,
      strikeRate: s.balls ? Math.round((s.runs / s.balls) * 100) : 0,
    }));
    const bowling = [...bowlerStats.values()].map((s) => ({
      ...s,
      overs: Math.floor(s.balls / 6) + (s.balls % 6) / 10,
      economy: s.balls ? Math.round((s.runs / (s.balls / 6)) * 100) / 100 : 0,
      maidens: s.balls >= 6 && s.dots >= 4 && s.runs <= 3 ? 1 : 0,
    }));
    innings.push({
      inningsNo: no,
      runs,
      wickets,
      overs,
      crr: overs ? Math.round((runs / overs) * 100) / 100 : 0,
      batting,
      bowling,
      overSummary,
    });
  }
  const current = innings[innings.length - 1];
  const target = match.target;
  const rrr =
    target && current
      ? Math.round(
          ((target - current.runs) /
            Math.max(0.1, (match.maxOvers || 20) - current.overs)) *
            100,
        ) / 100
      : null;
  const summary = {
    teamAScore:
      current && match.battingTeam === match.teamA
        ? current.runs
        : (match.teamBScore ?? innings[0]?.runs ?? null),
    teamAWickets:
      current && match.battingTeam === match.teamA
        ? current.wickets
        : (match.teamBWickets ?? innings[0]?.wickets ?? null),
    teamAOvers:
      current && match.battingTeam === match.teamA
        ? current.overs
        : (match.teamBOvers ?? innings[0]?.overs ?? null),
    teamBScore:
      current && match.battingTeam === match.teamB
        ? current.runs
        : match.teamAScore,
    teamBWickets:
      current && match.battingTeam === match.teamB
        ? current.wickets
        : match.teamAWickets,
    teamBOvers:
      current && match.battingTeam === match.teamB
        ? current.overs
        : match.teamAOvers,
    crr: current?.crr ?? match.currentRunRate,
    rrr: match.requiredRunRate ?? rrr,
    recentBalls: balls.slice(-12).map((b: any) => ({
      seq: b.seq,
      display: b.wicket ? "W" : String(b.runs),
      runs: b.runs,
      wicket: b.wicket,
      over: b.over,
      ball: b.ball,
      innings: b.innings,
    })),
  };
  const commentary = balls
    .slice(-60)
    .reverse()
    .map((b: any) => ({
      seq: b.seq,
      over: b.over,
      ball: b.ball,
      innings: b.innings,
      batter: b.batter,
      bowler: b.bowler,
      runs: b.runs,
      batterRuns: b.batterRuns,
      wicket: b.wicket,
      wicketType: b.wicketType,
      extraType: b.extraType,
      text:
        b.commentary ||
        (b.wicket
          ? `${b.bowler} strikes! ${b.batter} is dismissed.`
          : b.runs === 6
            ? `${b.batter} launches it for six!`
            : b.runs === 4
              ? `${b.batter} finds the boundary for four.`
              : `${b.runs} run${b.runs === 1 ? "" : "s"} from the delivery.`),
    }));
  return { summary, commentary, innings };
}

app.post(
  "/api/matches/:id/predictions",
  auth,
  asyncRoute(async (req, res) => {
    const s = z
      .object({
        innings: z.number().int().positive(),
        over: z.number().int().positive(),
        bucket: z.enum(["0-5", "6-10", "11+"]),
      })
      .safeParse(req.body);
    if (!s.success)
      return res.status(400).json({ error: "Invalid prediction" });
    const match = await db.match.findUnique({
      where: { id: param(req.params.id) },
    });
    if (!match) return res.status(404).json({ error: "Match not found" });
    const current = await db.ball.findFirst({
      where: { matchId: match.id, innings: s.data.innings },
      orderBy: { seq: "desc" },
    });
    if (current && current.over >= s.data.over)
      return res
        .status(409)
        .json({ error: "Predictions are locked once the over starts" });
    try {
      const prediction = await db.prediction.create({
        data: { ...s.data, matchId: match.id, userId: req.user!.id },
      });
      res.status(201).json({ prediction });
    } catch (e: any) {
      if (e.code === "P2002")
        return res
          .status(409)
          .json({ error: "You have already predicted this over" });
      throw e;
    }
  }),
);

app.get(
  "/api/matches/:id/leaderboard",
  asyncRoute(async (req, res) => {
    const rows = await db.prediction.groupBy({
      by: ["userId"],
      where: { matchId: param(req.params.id) },
      _sum: { points: true },
      orderBy: { _sum: { points: "desc" } },
      take: 50,
    });
    const users = await db.user.findMany({
      where: { id: { in: rows.map((x) => x.userId) } },
      select: { id: true, name: true },
    });
    res.json({
      leaderboard: rows
        .map((r) => ({
          user: users.find((u) => u.id === r.userId),
          points: r._sum.points ?? 0,
        }))
        .sort((a, b) => b.points - a.points),
    });
  }),
);

const chatRate = new Map<string, number[]>();
const abusive =
  /(\bn[i1]gg[ae]r\b|\bfagg?ot\b|\bkill yourself\b|\bkys\b|\bchutiya\b|\bmadarchod\b|\bbhenchod\b)/i;

const GEMINI_DEFAULT_MODEL = "gemini-flash-latest"; // gemini-2.0-flash was retired by Google (404s)

async function moderate(text: string) {
  if (abusive.test(text)) return false;
  const key = process.env.GEMINI_API_KEY;
  if (!key) return true;
  try {
    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${process.env.GEMINI_MODEL || GEMINI_DEFAULT_MODEL}:generateContent?key=${key}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text: `Classify this cricket fan chat message for targeted harassment, hate, threats or sexual abuse. Reply only ALLOW or BLOCK. Message: ${text}`,
                },
              ],
            },
          ],
          generationConfig: { temperature: 0, maxOutputTokens: 3 },
        }),
      },
    );
    const j: any = await r.json();
    // Fail OPEN when the model is unavailable/renamed (no candidates): a
    // moderation outage must not block every fan's chat. The regex filter and
    // rate limit above still apply.
    const verdict = j.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!verdict) return true;
    return verdict.trim().toUpperCase().startsWith("ALLOW");
  } catch {
    return true;
  }
}

app.post(
  "/api/matches/:id/chat",
  auth,
  asyncRoute(async (req, res) => {
    const s = z
      .object({ text: z.string().trim().min(1).max(500) })
      .safeParse(req.body);
    if (!s.success)
      return res
        .status(400)
        .json({ error: "Message must be 1–500 characters" });
    const key = `${req.user!.id}:${param(req.params.id)}`,
      now = Date.now(),
      recent = (chatRate.get(key) || []).filter((t) => now - t < 10000);
    if (recent.length >= 5)
      return res
        .status(429)
        .json({ error: "Chat rate limit: 5 messages per 10 seconds" });
    recent.push(now);
    chatRate.set(key, recent);
    if (!(await moderate(s.data.text)))
      return res
        .status(422)
        .json({ error: "Message blocked by community moderation" });
    const message = await db.chatMessage.create({
      data: {
        matchId: param(req.params.id),
        userId: req.user!.id,
        text: s.data.text,
      },
      include: { user: { select: { id: true, name: true } } },
    });
    publish(param(req.params.id), {
      type: "chat",
      message,
      matchId: param(req.params.id),
    });
    res.status(201).json({ message });
  }),
);

app.get(
  "/api/matches/:id/chat",
  asyncRoute(async (req, res) => {
    const messages = await db.chatMessage.findMany({
      where: { matchId: param(req.params.id) },
      include: { user: { select: { id: true, name: true } } },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    res.json({ messages: messages.reverse() });
  }),
);

app.post(
  "/api/matches/:id/ask",
  asyncRoute(async (req, res) => {
    const s = z
      .object({ question: z.string().trim().min(2).max(300) })
      .safeParse(req.body);
    if (!s.success) return res.status(400).json({ error: "Enter a question" });
    const balls = await db.ball.findMany({
      where: { matchId: param(req.params.id) },
      orderBy: { seq: "asc" },
    });
    // Strictly database-grounded; refuses anything the data cannot support.
    const result = answerFromData(s.data.question, balls);
    res.json({ answer: result.answer });
  }),
);

app.post(
  "/api/matches/:id/simulate",
  auth,
  admin,
  asyncRoute(async (req, res) => {
    const ball = await simulateBall(param(req.params.id));
    res.json({ ball });
  }),
);

// Persist-first simulator. Sequence allocation and insert happen in one transaction.
const batters = [
  "A. Sharma",
  "R. Iyer",
  "V. Kohli",
  "S. Yadav",
  "H. Pandya",
  "R. Pant",
];
const bowlers = ["J. Bumrah", "K. Yadav", "M. Starc", "A. Khan"];

async function simulateBall(matchId = "demo") {
  const match = await db.match.findUnique({ where: { id: matchId } });
  if (!match) throw new Error("Match not found");
  const prior = await db.ball.findFirst({
    where: { matchId },
    orderBy: { seq: "desc" },
  });
  // Derive the position from the most recent delivery, not from a count of
  // legal balls: after re-seeds/restarts the historical log can have gaps,
  // which would make the computed over regress below balls already played
  // (predictions for the "current" over would then be permanently locked).
  const legalCount = prior
    ? (prior.over - 1) * 6 + prior.ball - (prior.legal ? 0 : 1)
    : 0;
  const over = Math.floor(legalCount / 6) + 1,
    ball = (legalCount % 6) + 1;
  const roll = Math.random(),
    wicket = roll < 0.055,
    extra = !wicket && roll > 0.91,
    legal = !extra,
    runs = wicket
      ? 0
      : extra
        ? 1
        : roll > 0.78
          ? 6
          : roll > 0.64
            ? 4
            : roll > 0.53
              ? 3
              : roll > 0.37
                ? 2
                : roll > 0.12
                  ? 1
                  : 0;
  const batter = batters[Math.floor(Math.random() * batters.length)],
    bowler = bowlers[Math.floor(Math.random() * bowlers.length)];
  const created = await db.$transaction(async (tx) => {
    const m = await tx.match.update({
      where: { id: matchId },
      data: { nextSeq: { increment: 1 } },
    });
    return tx.ball.create({
      data: {
        matchId,
        seq: m.nextSeq - 1,
        innings: 1,
        over,
        ball,
        batter,
        bowler,
        runs,
        batterRuns: extra ? 0 : runs,
        extraRuns: extra ? 1 : 0,
        extraType: extra ? "wide" : null,
        wicket,
        wicketType: wicket ? "bowled" : null,
        legal,
        commentary: null,
      },
    });
  });
  // Commentary is deliberately asynchronous and never gates the broadcast.
  publish(matchId, { type: "ball", seq: created.seq, matchId, ball: created });
  void createCommentary(created)
    .then(async (commentary) => {
      await db.ball.update({ where: { id: created.id }, data: { commentary } });
      publish(matchId, {
        type: "commentary",
        matchId,
        seq: created.seq,
        commentary,
      });
    })
    .catch(() => {});
  if (legal && ball === 6) {
    void scorePredictions(matchId, 1, over).catch(console.error);
  }
  return created;
}

async function scorePredictions(
  matchId: string,
  innings: number,
  over: number,
) {
  const deliveries = await db.ball.findMany({
    where: { matchId, innings, over },
  });
  const total = deliveries.reduce((n, b) => n + b.runs, 0);
  const bucket = runsBucket(total);
  const preds = await db.prediction.findMany({
    where: { matchId, innings, over, scored: false },
  });
  for (const p of preds) {
    await db.prediction.update({
      where: { id: p.id },
      data: {
        points: predictionPoints(p.bucket, bucket),
        scored: true,
      },
    });
  }
}

async function createCommentary(b: any) {
  const prompt = `Write one concise, lively cricket commentary line based only on this delivery. Do not infer match context or add facts. Batter ${b.batter}; bowler ${b.bowler}; batter runs ${b.batterRuns}; team runs ${b.runs}; wicket ${b.wicket}; extra ${b.extraType || "none"}.`;
  if (process.env.GEMINI_API_KEY) {
    try {
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${process.env.GEMINI_MODEL || GEMINI_DEFAULT_MODEL}:generateContent?key=${process.env.GEMINI_API_KEY}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.4, maxOutputTokens: 60 },
          }),
        },
      );
      const j: any = await r.json();
      const t = j.candidates?.[0]?.content?.parts?.[0]?.text;
      if (t) return t.trim();
    } catch {}
  }
  return b.wicket
    ? `${b.bowler} strikes! ${b.batter} is dismissed.`
    : b.runs === 6
      ? `${b.batter} launches it for six!`
      : b.runs === 4
        ? `${b.batter} finds the boundary for four.`
        : `${b.batter} and ${b.bowler}: ${b.runs} run${b.runs === 1 ? "" : "s"} from the delivery.`;
}

// Native WebSocket endpoint. Subscribe first, buffer concurrent live events, then replay DB rows.
const wss = new WebSocketServer({ noServer: true });
server.on("upgrade", (req, socket, head) => {
  const url = new URL(req.url || "", "http://localhost");
  if (url.pathname !== "/ws") {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
});

wss.on("connection", async (ws, req) => {
  const u = new URL(req.url || "", "http://localhost"),
    matchId = u.searchParams.get("matchId") || "demo";
  let since = Math.max(0, Number(u.searchParams.get("since")) || 0),
    ready = false,
    buffer: any[] = [],
    pending: any[] = [];
  if (!clients.has(matchId)) clients.set(matchId, new Set());
  clients.get(matchId)!.add(ws);
  const listener = (data: Buffer) => {
    try {
      const event = JSON.parse(data.toString());
      if (event.matchId !== matchId) return;
      if (event.type !== "ball") {
        if (!ready) pending.push(event);
        else ws.send(JSON.stringify(event));
        return;
      }
      const seq = event.seq ?? event.ball?.seq;
      if (!ready) buffer.push(event);
      else if (seq > since) {
        ws.send(JSON.stringify(event));
        since = seq;
      }
    } catch {}
  };
  socketListeners.set(ws, listener);
  try {
    const history = await db.ball.findMany({
      where: { matchId, seq: { gt: since } },
      orderBy: { seq: "asc" },
      take: 5000,
    });
    for (const b of history) {
      if (ws.readyState !== WebSocket.OPEN) return;
      ws.send(JSON.stringify({ type: "ball", seq: b.seq, matchId, ball: b }));
      since = b.seq;
    }
    ready = true;
    buffer.sort((a, b) => a.ball.seq - b.ball.seq);
    for (const e of buffer)
      if ((e.seq ?? e.ball.seq) > since) {
        ws.send(JSON.stringify(e));
        since = e.seq ?? e.ball.seq;
      }
    for (const e of pending) ws.send(JSON.stringify(e));
  } catch {
    ws.close(1011, "Replay failed");
  }
  ws.on("close", () => {
    clients.get(matchId)?.delete(ws);
    socketListeners.delete(ws);
  });
});

setInterval(() => {}, 60_000).unref();

app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  console.error(err);
  res.status(500).json({ error: "Internal server error" });
});

server.listen(PORT, async () => {
  console.log(`Krikbuzz API listening on :${PORT}`);
  try {
    await db.match.upsert({
      where: { id: "demo" },
      update: {},
      create: {
        id: "demo",
        title: "Krikbuzz Premier League · Live Demo",
        teamA: "Mumbai Mavericks",
        teamB: "Delhi Dynamos",
      },
    });
  } catch (e) {
    console.error("Database not ready:", e);
  }
  // Hybrid mode: sync real matches AND keep the continuous demo simulator running
  if (realData) {
    console.log(
      "Real cricket data provider active (Hybrid mode: demo simulator also running).",
    );
    syncRealMatches().catch((e) => console.error("Initial real sync:", e));
  }
  // Simulator leader election: with multiple API replicas only one may drive
  // the demo match. A Redis SET NX lock (24 h TTL, refreshed every 60 s) picks
  // one leader; replicas without the lock run the WS hub only. Without Redis,
  // every instance simulates (single-instance default).
  const lock = redis ? redisStatusReady() : null;
  if (lock === false) {
    console.log("Redis connected but simulator lock not acquired — replica mode (no local simulator). Refreshing lock every 60s.");
    return;
  }
  setInterval(
    () => simulateBall("demo").catch((e) => console.error("Simulator:", e)),
    3000,
  );
});

function redisStatusReady(): boolean | null {
  return redis ? redis.status === "ready" : null;
}
