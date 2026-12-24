import { PrismaClient } from '@prisma/client';

const db = new PrismaClient();

type CricApiScore = {
  r?: number;
  w?: number;
  o?: number;
  inning?: string;
};

type CricApiMatch = {
  id: string;
  name: string;
  matchType?: string;
  status?: string;
  venue?: string;
  dateTimeGMT?: string;
  teams?: string[];
  score?: CricApiScore[];
  matchStarted?: boolean;
  matchEnded?: boolean;
};

export async function syncRealMatches() {
  const apiKey = process.env.CRICKET_API_KEY;
  const apiBase = process.env.CRICKET_API_BASE || 'https://api.cricapi.com/v1';

  if (!apiKey) {
    console.log('[LiveSync] No CRICKET_API_KEY set — running demo match only.');
    return;
  }

  try {
    const res = await fetch(
      `${apiBase}/currentMatches?apikey=${encodeURIComponent(apiKey)}&offset=0`
    );
    if (!res.ok) {
      console.warn(`[LiveSync] API responded with HTTP ${res.status}`);
      return;
    }

    const json = await res.json();
    if (json?.status !== 'success' || !Array.isArray(json?.data)) {
      console.warn('[LiveSync] Unexpected API response or quota limit reached.');
      return;
    }

    let syncedCount = 0;

    for (const m of json.data as CricApiMatch[]) {
      // Never overwrite the local continuous demo simulator
      if (!m.id || m.id === 'demo') continue;

      const status = m.matchEnded
        ? 'COMPLETED'
        : m.matchStarted
        ? 'LIVE'
        : 'UPCOMING';

      const teamA = m.teams?.[0] ?? 'Team A';
      const teamB = m.teams?.[1] ?? 'Team B';

      await db.match.upsert({
        where: { id: m.id },
        update: {
          title: m.name,
          status,
          innings: m.score?.length ? Math.min(m.score.length, 2) : 1,
        },
        create: {
          id: m.id,
          title: m.name,
          teamA,
          teamB,
          status,
          innings: m.score?.length ? Math.min(m.score.length, 2) : 1,
          nextSeq: 1,
        },
      });

      syncedCount++;
    }

    console.log(`[LiveSync] Synced ${syncedCount} real matches into PostgreSQL.`);
  } catch (err) {
    console.error('[LiveSync] Sync failed (falling back to DB/demo):', err);
  }
}

export function startLiveSync() {
  // Run once on startup
  syncRealMatches();

  // Poll every 15 minutes (max 96 hits/day, stays within 100/day free tier)
  const FIFTEEN_MINUTES = 15 * 60 * 1000;
  setInterval(syncRealMatches, FIFTEEN_MINUTES);
}