// Real cricket data provider adapter (CricketData.org / cricapi v1).
// Set CRICKET_API_KEY to pull live, upcoming and completed matches with real
// team names, squads and scorecards. Without a key the app falls back to the
// seeded demo data. Get a free key at https://cricketdata.org
const API_KEY = process.env.CRICKET_API_KEY || "";
const API_BASE = "https://api.cricapi.com/v1";
const TIMEOUT_MS = 8000;
const REFRESH_MS = Number(process.env.CRICKET_REFRESH_MS || 15000);
// Circuit breaker: after consecutive failures (quota / network / invalid key)
// stop hitting the provider for a while so the free tier is never spammed.
let consecutiveFailures = 0;
let backoffUntil = 0;
const BACKOFF_MS = Number(process.env.CRICKET_BACKOFF_MS || 10 * 60_000); // 10 min

export function providerBlocked() {
  return Date.now() < backoffUntil;
}

export type ExternalMatch = {
  id: string;
  title: string;
  series?: string;
  status: "LIVE" | "UPCOMING" | "COMPLETED";
  statusText?: string;
  format?: string;
  teamA: string;
  teamB: string;
  venue?: string;
  city?: string;
  startTime?: string;
  score?: string;
  teamAScore?: number | null;
  teamAWickets?: number | null;
  teamAOvers?: number | null;
  teamBScore?: number | null;
  teamBWickets?: number | null;
  teamBOvers?: number | null;
};

async function fetchExternal<T = any>(path: string): Promise<T | null> {
  if (!API_KEY) return null;
  if (providerBlocked()) return null; // circuit breaker open — use cached data
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const url = `${API_BASE}${path}${path.includes("?") ? "&" : "?"}apikey=${API_KEY}`;
    const r = await fetch(url, { signal: controller.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status} for ${path.split("?")[0]}`);
    const j = await r.json();
    if (j.status !== "success") {
      // cricapi reports quota exhaustion / bad key as status != success
      throw new Error(`Provider error: ${j.reason || j.status || "unknown"}`);
    }
    consecutiveFailures = 0;
    return j;
  } catch (e: any) {
    consecutiveFailures += 1;
    if (consecutiveFailures >= 3) {
      backoffUntil = Date.now() + BACKOFF_MS;
      consecutiveFailures = 0;
      console.warn(
        `[cricketData] provider failing repeatedly (${e?.message}) — backing off ${Math.round(BACKOFF_MS / 60000)} min; serving cached PostgreSQL data + demo simulator.`,
      );
    } else {
      console.warn(
        `[cricketData] ${e?.message || e} — falling back to cached data.`,
      );
    }
    return null; // graceful fallback
  } finally {
    clearTimeout(timer);
  }
}

const statusOf = (ms: string): ExternalMatch["status"] => {
  const s = String(ms || "").toLowerCase();
  if (
    s.includes("complete") ||
    s.includes("won") ||
    s.includes("abandon") ||
    s.includes("draw") ||
    s.includes("result")
  )
    return "COMPLETED";
  if (
    s.includes("upcoming") ||
    s.includes("not started") ||
    s.includes("match not")
  )
    return "UPCOMING";
  return "LIVE";
};

const mapMatches = (list: any[]): ExternalMatch[] =>
  (list || [])
    .filter((m) => m && m.id)
    .map((m) => {
      const teams: string[] = m.teams || [];
      const score: any[] = m.score || [];
      const sA = score.find((s) =>
        s.inning?.toLowerCase().includes((teams[0] || "").toLowerCase()),
      );
      const sB = score.find((s) =>
        s.inning?.toLowerCase().includes((teams[1] || "").toLowerCase()),
      );
      const scoreText = [
        sA ? `${sA.inning}: ${sA.r}/${sA.w} (${sA.o})` : "",
        sB ? `${sB.inning}: ${sB.r}/${sB.w} (${sB.o})` : "",
      ]
        .filter(Boolean)
        .join(" · ");
      return {
        id: String(m.id),
        title: m.name || `${teams[0] || "Team A"} vs ${teams[1] || "Team B"}`,
        series: m.series,
        status: statusOf(m.matchStarted ? m.status || "live" : "upcoming"),
        statusText: m.status,
        format: m.matchType,
        teamA: teams[0] || m.teamInfo?.[0]?.name || "Team A",
        teamB: teams[1] || m.teamInfo?.[1]?.name || "Team B",
        venue: m.venue,
        city: m.venue,
        startTime: m.dateTimeGMT,
        score: scoreText || undefined,
        // Real per-innings numbers from the free feed's score array.
        teamAScore: sA?.r ?? null,
        teamAWickets: sA?.w ?? null,
        teamAOvers: sA?.o ?? null,
        teamBScore: sB?.r ?? null,
        teamBWickets: sB?.w ?? null,
        teamBOvers: sB?.o ?? null,
      };
    });

/** All current matches (live + not started) */
export async function externalMatches(): Promise<ExternalMatch[] | null> {
  const j = await fetchExternal("/currentMatches?offset=0");
  if (!j?.data) return null;
  return mapMatches(j.data);
}

/** Recently finished matches. Returns null when unavailable for the key. */
export async function externalRecentMatches(): Promise<ExternalMatch[] | null> {
  // NOTE: "recentMatches" is not enabled on some free keys (returns
  // "Invalid API requested"); completed matches also arrive via
  // currentMatches, so a failure here is harmless.
  const j = await fetchExternal("/recentMatches?offset=0");
  if (!j?.data) return null;
  return mapMatches(j.data);
}

/** Match info (live status + per-innings score) for one match. */
export async function externalScorecard(matchId: string) {
  const j = await fetchExternal(
    `/match_info?id=${encodeURIComponent(matchId)}`,
  );
  return j?.data ?? null;
}

/**
 * Full scorecard with per-innings batting/bowling stats (real player names,
 * runs, balls, wickets). Endpoint: /match_scorecard. The v1 API returns one
 * of two shapes depending on the key tier:
 *   a) { data: [ { batting: [...], bowling: [...], ... } ] }  (array of innings)
 *   b) { data: { scorecard: [ { batting: [...], bowling: [...] } ] } } (nested)
 * Tier (b) keys sometimes return batting/bowling as whitespace strings
 * (scorecard not provisioned for that match) — those yield no players.
 * Normalises both shapes to the innings array, or null when no player data
 * exists for this match/key.
 */
export async function externalFullScorecard(matchId: string) {
  const j = await fetchExternal(
    `/match_scorecard?id=${encodeURIComponent(matchId)}`,
  );
  const d = j?.data;
  if (Array.isArray(d) && d.length) return d;
  const nested = d?.scorecard;
  if (Array.isArray(nested) && nested.length) {
    // Only keep innings that actually carry player arrays; whitespace-string
    // batting/bowling means the provider has no card for this fixture.
    const usable = nested.filter(
      (i: any) => Array.isArray(i?.batting) && i.batting.length,
    );
    return usable.length ? usable : null;
  }
  return null;
}

/** Squad (players with names & roles) for both teams of a match. */
export async function externalSquad(matchId: string) {
  // NOTE: the v1 endpoint is "match_squad" (per official CricketData code
  // samples). "squad" is not a valid v1 endpoint name.
  const j = await fetchExternal(
    `/match_squad?id=${encodeURIComponent(matchId)}`,
  );
  return j?.data ?? null;
}

export const isExternalConfigured = () => !!API_KEY;
export const externalRefreshMs = () => REFRESH_MS;
