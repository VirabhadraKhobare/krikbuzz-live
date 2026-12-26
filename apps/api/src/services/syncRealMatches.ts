// Syncs real provider data (CricketData.org / cricapi) into the Prisma DB so
// every existing route (/api/matches, /api/matches/:id, WebSocket replay,
// predictions, chat) serves real live / upcoming / completed matches.
//
// Free-tier quota protection:
//   - Full list sync (currentMatches + recentMatches): max once per 15 minutes.
//   - Per-match scorecard refresh (ext:* match view): max once per 60 seconds
//     per match, enforced in index.ts via notifyScorecardRefresh cooldown.
//   - Circuit breaker in cricketData.ts stops all calls for 10 min after 3
//     consecutive provider failures.
//   - The local `demo` match is never touched by the sync.
import { PrismaClient, MatchStatus } from "@prisma/client";
import {
  externalMatches,
  externalRecentMatches,
  externalSquad,
  externalFullScorecard,
  isExternalConfigured,
  type ExternalMatch,
} from "./cricketData.js";

const db = new PrismaClient();
// Player stat rows already written from a scorecard, keyed by matchId —
// scorecard endpoint is quota-expensive, so only refetch when the recorded
// score in PostgreSQL is behind the recorded provider score.
const scorecardSyncedAt = new Map<string, number>();
// 15-minute cooldown for the full list sync (100 hits/day free tier).
const LIST_TTL_MS = Number(process.env.CRICKET_LIST_TTL_MS || 15 * 60_000);
// 60-second cooldown for refreshing a single match's live score.
const SCORE_TTL_MS = Number(process.env.CRICKET_SCORE_TTL_MS || 60_000);

let lastListSync = 0;
let syncing: Promise<void> | null = null;
// Per-ext-match scorecard cooldown timestamps.
const lastScoreSync = new Map<string, number>();
// "recentMatches" is not enabled on some free keys ("Invalid API requested").
// Remember the failure so it is only attempted once per process instead of
// burning a daily hit on every list sync.
let recentMatchesDisabled = false;
// Max squad fetches per list sync — each one costs a daily hit, and syncing
// squads for all ~25 current matches would exhaust the free tier instantly.
const SQUADS_PER_SYNC = Number(process.env.CRICKET_SQUADS_PER_SYNC || 4);

function normFormat(m: ExternalMatch): any {
  const f = (m.format || "").toLowerCase();
  if (f.includes("test")) return "TEST";
  if (f.includes("odi") || f.includes("one-day")) return "ODI";
  if (f.includes("t20")) return "T20";
  return "FRANCHISE";
}

async function upsertSquad(extId: string) {
  const matchId = `ext:${extId}`;
  try {
    const squads = await externalSquad(extId);
    if (!Array.isArray(squads)) return;
    const match = await db.match.findUnique({
      where: { id: matchId },
      select: { teamA: true, teamB: true },
    });
    const norm = (s: string | null | undefined) =>
      (s || "").toLowerCase().replace(/[^a-z]/g, "");
    // Match each squad's team name against the stored teamA/teamB names so
    // players land on the correct side (no more "starts with A" guessing).
    const sideFor = (teamName: string): "A" | "B" => {
      const t = norm(teamName);
      const a = norm(match?.teamA),
        b = norm(match?.teamB);
      if (a && (t.includes(a) || a.includes(t))) return "A";
      if (b && (t.includes(b) || b.includes(t))) return "B";
      return "A";
    };
    for (const team of squads) {
      const side = sideFor(team.teamName || "");
      for (const p of team.players || []) {
        if (!p?.name) continue;
        const playerId = `ext:${extId}:${side}:${p.id || p.name}`;
        const player = await db.player.upsert({
          where: { id: playerId },
          update: { name: p.name },
          create: {
            id: playerId,
            name: p.name,
            shortName: p.shortname || p.name,
            role: /wick/i.test(p.role || "")
              ? "WICKET_KEEPER"
              : /all/i.test(p.role || "")
                ? "ALL_ROUNDER"
                : /bowl/i.test(p.role || "")
                  ? "BOWLER"
                  : "BATTER",
            country: team.teamName || (null as any),
          },
        });
        await db.matchPlayer.upsert({
          where: { matchId_playerId: { matchId, playerId: player.id } },
          update: {},
          create: {
            matchId: matchId,
            playerId: player.id,
            teamSide: side,
            isPlayingXI: true,
          },
        });
      }
    }
  } catch {
    /* squad fetch is best-effort */
  }
}

async function syncOnce() {
  const current = await externalMatches();
  // Only hit recentMatches until it proves unavailable for this key.
  const recent = recentMatchesDisabled ? null : await externalRecentMatches();
  if (!recent && !recentMatchesDisabled) {
    recentMatchesDisabled = true;
    console.warn(
      "[syncRealMatches] recentMatches unavailable for this key — skipping it to save daily quota.",
    );
  }
  const list = [...(current || []), ...(recent || [])];
  if (!list.length) return;

  let squadBudget = SQUADS_PER_SYNC;
  for (const m of list) {
    if (m.id === "demo") continue; // never overwrite the local demo match
    const status: any =
      m.status === "COMPLETED"
        ? MatchStatus.COMPLETED
        : m.status === "UPCOMING"
          ? MatchStatus.UPCOMING
          : MatchStatus.LIVE;
    const common = {
      title: m.title,
      series: m.series || (null as any),
      format: normFormat(m),
      status,
      statusText: m.statusText || m.score || (null as any),
      currentStatusText: m.score || m.statusText || (null as any),
      teamA: m.teamA,
      teamB: m.teamB,
      teamAShort: m.teamA.slice(0, 3).toUpperCase(),
      teamBShort: m.teamB.slice(0, 3).toUpperCase(),
      venue: m.venue || (null as any),
      city: m.city || (null as any),
      startTime: m.startTime ? new Date(m.startTime) : null,
      // Real live scores from the free feed so the dashboard shows runs/overs.
      teamAScore: m.teamAScore ?? null,
      teamAWickets: m.teamAWickets ?? null,
      teamAOvers: m.teamAOvers ?? null,
      teamBScore: m.teamBScore ?? null,
      teamBWickets: m.teamBWickets ?? null,
      teamBOvers: m.teamBOvers ?? null,
    };
    await db.match.upsert({
      where: { id: `ext:${m.id}` },
      update: common,
      create: { id: `ext:${m.id}`, ...common },
    });
    // Fire-and-forget squads so the match list stays fast. The squad
    // endpoint (match_squad) is quota-expensive: only for LIVE matches,
    // capped per sync, and never for matches that already have players.
    const matchId = `ext:${m.id}`;
    const known = await db.matchPlayer.count({ where: { matchId } });
    // Squads for every listed match missing players (LIVE first), capped per
    // sync to stay inside the free-tier quota.
    if (!known && squadBudget > 0) {
      squadBudget -= 1;
      void upsertSquad(m.id);
    }
  }
}

/**
 * Throttled list sync. Called from GET /api/matches in the background —
 * never blocks the HTTP response. Never throws.
 */
export async function syncRealMatches() {
  if (!isExternalConfigured()) return;
  const now = Date.now();
  if (now - lastListSync < LIST_TTL_MS) return;
  if (syncing) return syncing;
  lastListSync = now;
  syncing = syncOnce()
    .catch((e) => console.warn("Real-data sync failed:", e?.message || e))
    .finally(() => {
      syncing = null;
    });
  return syncing;
}

/**
 * Refresh a single ext:* match's live score. Throttled to once per 60s per
 * match so rapid browser refreshes can't burn the quota. Returns true if a
 * fetch was actually attempted. Never throws.
 */
export function scorecardSyncAllowed(matchId: string): boolean {
  const now = Date.now();
  const last = lastScoreSync.get(matchId) || 0;
  if (now - last < SCORE_TTL_MS) return false;
  lastScoreSync.set(matchId, now);
  return true;
}

async function ensurePlayer(matchId: string, name: string, team: string) {
  const pid = `extp:${matchId}:${name}`;
  const p = await db.player.upsert({
    where: { id: pid },
    update: { name },
    create: {
      id: pid,
      name,
      shortName: name,
      role: "BATTER",
      country: team || (null as any),
    },
  });
  return p.id;
}

/**
 * Map a real provider scorecard (cricketScorecard endpoint) into per-player
 * MatchPlayer stats and InningsSummary rows so the UI's batting/bowling/
 * scoreboard sections render real player data for ext:* matches. Defensive
 * against both batsman/batter field naming variants. Never throws.
 */
async function syncScorecard(
  matchId: string,
  injected?: any,
  injectedScores?: any[],
) {
  const data = injected ?? (await externalFullScorecard(matchId.slice(4)));
  if (!Array.isArray(data) || !data.length) return;
  // Team sides must be derived from the real team names: batting rows belong
  // to whichever side (A/B) the batting team is, bowling rows to the other.
  // (Previously every batter was hardcoded to side "A", which put team B's
  // entire batting card on the wrong squad.)
  const match: any = await db.match.findUnique({ where: { id: matchId } });
  // Totals from the provider's live score list (nested shape): kept on a local
  // variable, never on the Prisma row. Used when per-innings r/w/o is absent.
  const scoreList: any[] = injectedScores || [];
  const norm = (s: string | null | undefined) =>
    (s || "").toLowerCase().replace(/[^a-z]/g, "");
  const sideOf = (teamName: string): "A" | "B" => {
    const t = norm(teamName);
    if (!t) return "A";
    const a = norm(match?.teamA),
      b = norm(match?.teamB);
    // prefix/suffix containment handles "India" vs "India (W)" etc.
    if (a && (t.includes(a) || a.includes(t))) return "A";
    if (b && (t.includes(b) || b.includes(t))) return "B";
    return "A";
  };
  let inningsNo = 0;
  for (const inn of data) {
    inningsNo += 1;
    const battingTeam: string = inn.inning || inn.battingteam || "";
    const battingList: any[] = Array.isArray(inn.batting) ? inn.batting : [];
    const bowlingList: any[] = Array.isArray(inn.bowling) ? inn.bowling : [];

    // --- batting rows: real player names, runs, balls, 4s/6s, dismissal ---
    let order = 0;
    for (const b of battingList) {
      const name: string =
        (b.batsman?.name as string) ||
        (b.batter?.name as string) ||
        b.batsman ||
        b.batter;
      if (!name || typeof name !== "string") continue;
      const playerId = await ensurePlayer(matchId, name, battingTeam);
      order += 1;
      const side = sideOf(battingTeam);
      const dtext: string =
        b.batsman?.dismissiontext ||
        b.batter?.dismissiontext ||
        b.dismissiontext ||
        (b.batsman?.batted === "not out" || b.batter?.batted === "not out"
          ? "not out"
          : "");
      // cricapi variants: b.runs may be an object {M,B,"4s","6s",SR} or a
      // number; older shapes put numbers directly on b.r/b.b.
      const r = b.runs ?? b.batsman?.runs ?? b.batter?.runs ?? {};
      const runsObj = typeof r === "object" ? r : { M: r };
      const num = (v: any) => {
        const n = Number(v);
        return Number.isFinite(n) ? n : 0;
      };
      const stat = {
        runs: num(runsObj.M ?? runsObj.r ?? b.r),
        ballsFaced: num(
          runsObj.B ?? b.batsman?.balls ?? b.batter?.balls ?? b.b,
        ),
        fours: num(runsObj["4s"] ?? b.batsman?.["4s"] ?? b.batter?.["4s"]),
        sixes: num(runsObj["6s"] ?? b.batsman?.["6s"] ?? b.batter?.["6s"]),
        strikeRate: num(runsObj.SR ?? b.batsman?.sr ?? b.batter?.sr) || null,
        dismissalText: dtext || null,
        isOut: !!dtext && dtext.toLowerCase() !== "not out",
        battingOrder: order,
      };
      await db.matchPlayer.upsert({
        where: { matchId_playerId: { matchId, playerId } },
        update: { ...stat, teamSide: side },
        create: { matchId, playerId, teamSide: side, ...stat },
      });
    }

    // --- bowling rows: real bowler names, overs, runs, wickets ---
    for (const b of bowlingList) {
      const name: string = b.bowler?.name || b.bowler;
      if (typeof name !== "string" || !name) continue;
      const playerId = await ensurePlayer(matchId, name, battingTeam);
      const bowlSide: "A" | "B" = sideOf(battingTeam) === "A" ? "B" : "A";
      const ov = Number(b.bowler?.O ?? b.o ?? 0) || 0;
      const conceded = Number(b.bowler?.R ?? b.r ?? 0) || 0;
      const wkts = Number(b.bowler?.W ?? b.w ?? 0) || 0;
      const stat = {
        oversBowled: ov,
        runsConceded: conceded,
        wickets: wkts,
        economy: ov ? Math.round((conceded / ov) * 100) / 100 : null,
        maidens: Number(b.bowler?.M ?? b.m ?? 0) || 0,
      };
      await db.matchPlayer.upsert({
        where: { matchId_playerId: { matchId, playerId } },
        update: { ...stat, teamSide: bowlSide },
        create: { matchId, playerId, teamSide: bowlSide, ...stat },
      });
    }

    // --- innings summary (drives the top scoreboard) ---
    const runsSum = battingList.reduce((n, b) => {
      const r = b.runs ?? b.batsman?.runs ?? b.batter?.runs ?? {};
      const v = typeof r === "object" ? (r.M ?? r.r) : r;
      const n2 = Number(v);
      return n + (Number.isFinite(n2) ? n2 : 0);
    }, 0);
    const wicketsSum = battingList.filter((b) => {
      const d =
        b.batsman?.dismissiontext ||
        b.batter?.dismissiontext ||
        b.dismissiontext;
      return d && String(d).toLowerCase() !== "not out";
    }).length;
    const summary = {
      battingTeam,
      // Nested provider shape carries totals in score[i] (matched by inning
      // name); the array shape carries r/w/o directly on the innings.
      runs:
        Number(inn.r ?? 0) ||
        (() => {
          const s = scoreList.find((x: any) =>
            norm(x.inning || "").includes(norm(battingTeam).slice(0, 8)),
          );
          return Number(s?.r ?? runsSum);
        })(),
      wickets:
        Number(inn.w ?? 0) ||
        (() => {
          const s = scoreList.find((x: any) =>
            norm(x.inning || "").includes(norm(battingTeam).slice(0, 8)),
          );
          return Number(s?.w ?? wicketsSum);
        })(),
      overs:
        Number(inn.o || 0) ||
        (() => {
          const s = scoreList.find((x: any) =>
            norm(x.inning || "").includes(norm(battingTeam).slice(0, 8)),
          );
          return Number(s?.o ?? 0);
        })(),
    };
    await db.inningsSummary.upsert({
      where: { matchId_inningsNo: { matchId, inningsNo } },
      update: summary,
      create: {
        matchId,
        inningsNo,
        bowlingTeam: "",
        ...summary,
      },
    });
  }
}

/**
 * Fetch + persist the real full scorecard (players, runs, wickets) for an
 * ext:* match. Only fetched once per match per process; if the scorecard
 * endpoint fails or the quota is exhausted, existing data is kept and the
 * UI falls back gracefully. Never throws.
 */
export async function syncMatchScorecard(
  matchId: string,
  injected?: any,
  injectedScores?: any[],
) {
  if (!isExternalConfigured() && !injected) return;
  const last = scorecardSyncedAt.get(matchId) || 0;
  // Re-fetch at most once per 5 minutes per match.
  if (Date.now() - last < 5 * 60_000) return;
  scorecardSyncedAt.set(matchId, Date.now());
  try {
    await syncScorecard(matchId, injected, injectedScores);
  } catch (e: any) {
    console.warn(
      `[syncRealMatches] scorecard sync failed for ${matchId}: ${e?.message || e}`,
    );
  }
}
