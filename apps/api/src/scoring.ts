// Pure cricket scoring + prediction logic. No DB, no I/O — fully unit-testable.

/** Overs displayed cricket-style (e.g. 65 legal balls => 10.5) */
export function oversFromLegal(legalBalls: number): number {
  return Math.floor(legalBalls / 6) + (legalBalls % 6) / 10;
}

export const BUCKETS = ["0-5", "6-10", "11+"] as const;
export type Bucket = (typeof BUCKETS)[number];

/** Runs-in-over -> prediction bucket. */
export function runsBucket(runs: number): Bucket {
  return runs <= 5 ? "0-5" : runs <= 10 ? "6-10" : "11+";
}

/** 10 for exact bucket, 3 for adjacent, 0 otherwise. */
export function predictionPoints(predicted: string, actual: Bucket): number {
  const dist = Math.abs(
    BUCKETS.indexOf(predicted as Bucket) - BUCKETS.indexOf(actual),
  );
  return dist === 0 ? 10 : dist === 1 ? 3 : 0;
}

export type BallLike = {
  runs: number;
  batterRuns: number;
  extraRuns: number;
  extraType: string | null;
  wicket: boolean;
  legal: boolean;
};

/** Innings totals from a ball list. Wides/no-balls: extras count to team,
 *  not to legal-ball count; byes/leg-byes count as legal + team runs but not
 *  batter runs (modelled via batterRuns already being 0 for them). */
export function inningsTotals(balls: BallLike[]) {
  let runs = 0,
    wickets = 0,
    legal = 0,
    extras = 0;
  for (const b of balls) {
    runs += b.runs;
    extras += b.extraRuns;
    if (b.wicket) wickets += 1;
    if (b.legal) legal += 1;
  }
  return { runs, wickets, legal, overs: oversFromLegal(legal), extras };
}

/** State for the next delivery given how many legal balls have been bowled.
 *  Wides/no-balls do not advance the legal-ball count (caller passes the
 *  incremented-only-when-legal count). Overs and ball numbers are 1-based. */
export function nextBallPosition(legalCount: number) {
  return { over: Math.floor(legalCount / 6) + 1, ball: (legalCount % 6) + 1 };
}
