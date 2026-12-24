export const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";

export type User = { id: string; name: string; email: string; role: string };
export type MatchDTO = {
  id: string;
  title: string;
  series: string | null;
  format: "TEST" | "ODI" | "T20" | "FRANCHISE";
  status: "LIVE" | "UPCOMING" | "COMPLETED";
  statusText: string | null;
  currentStatusText: string | null;
  teamA: string;
  teamB: string;
  teamAShort: string | null;
  teamBShort: string | null;
  venue: string | null;
  city: string | null;
  country: string | null;
  startTime: string | null;
  toss: string | null;
  result: string | null;
  teamAScore: number | null;
  teamAWickets: number | null;
  teamAOvers: number | null;
  teamBScore: number | null;
  teamBWickets: number | null;
  teamBOvers: number | null;
  battingTeam: string | null;
  target: number | null;
  currentRunRate: number | null;
  requiredRunRate: number | null;
  recentOvers: string | null;
  featured: boolean;
  innings: number;
};
export type BallDTO = {
  id: string;
  seq: number;
  innings: number;
  over: number;
  ball: number;
  batter: string;
  bowler: string;
  runs: number;
  batterRuns: number;
  extraRuns: number;
  extraType: string | null;
  wicket: boolean;
  wicketType: string | null;
  legal: boolean;
  commentary: string | null;
};
export type PlayerStatDTO = {
  id: string;
  teamSide: string;
  isPlayingXI: boolean;
  battingOrder: number | null;
  runs: number;
  ballsFaced: number;
  fours: number;
  sixes: number;
  wickets: number;
  oversBowled: number;
  runsConceded: number;
  maidens: number;
  economy: number | null;
  strikeRate: number | null;
  dismissalText: string | null;
  isOut: boolean;
  isOnStrike: boolean;
  isNonStriker: boolean;
  isCurrentBowler: boolean;
  player: {
    id: string;
    name: string;
    shortName: string | null;
    role: "BATTER" | "BOWLER" | "ALL_ROUNDER" | "WICKET_KEEPER";
    isCaptain: boolean;
    country: string | null;
  };
};
export type InningsSummaryDTO = {
  id: string;
  inningsNo: number;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  overs: number;
  extras: number;
  target: number | null;
  fallOfWickets: string | null;
};
export type MatchDetailDTO = {
  match: MatchDTO & {
    inningsSummaries: InningsSummaryDTO[];
    players: PlayerStatDTO[];
  };
  summary: {
    teamAScore: number | null;
    teamAWickets: number | null;
    teamAOvers: number | null;
    teamBScore: number | null;
    teamBWickets: number | null;
    teamBOvers: number | null;
    crr: number | null;
    rrr: number | null;
    recentBalls: {
      seq: number;
      display: string;
      runs: number;
      wicket: boolean;
    }[];
  };
  commentary: {
    seq: number;
    over: number;
    ball: number;
    innings: number;
    batter: string;
    bowler: string;
    runs: number;
    batterRuns: number;
    wicket: boolean;
    wicketType: string | null;
    extraType: string | null;
    text: string;
  }[];
};
export type SummaryDTO = {
  teamAScore: number | null;
  teamAWickets: number | null;
  teamAOvers: number | null;
  teamBScore: number | null;
  teamBWickets: number | null;
  teamBOvers: number | null;
  crr: number | null;
  rrr: number | null;
  recentBalls: {
    seq: number;
    display: string;
    runs: number;
    wicket: boolean;
  }[];
};

export async function fetchJSON(path: string, options: RequestInit = {}) {
  const token =
    typeof window !== "undefined"
      ? localStorage.getItem("krikbuzz_token") || ""
      : "";
  const r = await fetch(`${API}${path}`, {
    ...options,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    },
  });
  const j = await r
    .json()
    .catch(() => ({ error: "Unexpected server response" }));
  if (!r.ok) throw new Error(j.error || `Request failed (${r.status})`);
  return j;
}

export function oversText(o: number | null | undefined) {
  if (o == null) return "0.0";
  const whole = Math.floor(o),
    frac = Math.round((o - whole) * 10);
  return `${whole}.${frac}`;
}

// Renders a UTC timestamp in the viewer's local timezone (falls back to IST label).
export function timeIST(iso: string | null | undefined) {
  if (!iso) return "TBC";
  const d = new Date(iso);
  if (isNaN(+d)) return "TBC";
  return d.toLocaleString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
}

const PALETTE = [
  "#c5f467",
  "#65d9d1",
  "#ff9f6b",
  "#b39dff",
  "#ffd166",
  "#7cd4ff",
  "#ff8fab",
  "#9ef0a0",
];
export function flagColor(seed: string) {
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) % 9973;
  return PALETTE[h % PALETTE.length];
}

export const ROLE_BADGE: Record<string, string> = {
  BATTER: "BAT",
  BOWLER: "BOWL",
  ALL_ROUNDER: "AR",
  WICKET_KEEPER: "WK",
};
