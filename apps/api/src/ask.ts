// Grounded "Ask the Match": every answer is computed from stored ball data.
// The LLM is never used to compute facts. Unanswerable questions are refused.

export type AskBall = {
  runs: number;
  batterRuns: number;
  wicket: boolean;
  legal: boolean;
  over: number;
  ball: number;
  batter: string;
  bowler: string;
  innings: number;
};

export type AskResult = {
  answer: string;
  grounded: boolean;
  topic:
    | "top-scorer"
    | "score"
    | "wickets"
    | "overs"
    | "last-ball"
    | "refused"
    | "no-data";
};

const REFUSAL =
  "I can only answer questions supported by the stored match data: total score, wickets, overs, run rate, top scorer, and the latest delivery. I cannot answer anything else.";

export function answerFromData(question: string, balls: AskBall[]): AskResult {
  const q = question.toLowerCase();
  if (!balls.length)
    return {
      answer: "There is no ball-by-ball data for this match yet.",
      grounded: false,
      topic: "no-data",
    };

  const totals = balls.reduce(
    (a, b) => {
      a.runs += b.runs;
      a.wickets += b.wicket ? 1 : 0;
      a.legal += b.legal ? 1 : 0;
      return a;
    },
    { runs: 0, wickets: 0, legal: 0 },
  );

  const batterRuns = new Map<string, number>();
  for (const b of balls)
    batterRuns.set(b.batter, (batterRuns.get(b.batter) || 0) + b.batterRuns);

  if (/top scorer|most runs|highest (run|score)|leading run/.test(q)) {
    const [name, runs] = [...batterRuns.entries()].sort(
      (a, b) => b[1] - a[1],
    )[0];
    return {
      answer: `${name} is the top scorer with ${runs} runs.`,
      grounded: true,
      topic: "top-scorer",
    };
  }
  if (/score|total runs|how many runs|runs\b/.test(q)) {
    const o = Math.floor(totals.legal / 6),
      b = totals.legal % 6;
    return {
      answer: `${totals.runs} runs for ${totals.wickets} wickets in ${o}.${b} overs.`,
      grounded: true,
      topic: "score",
    };
  }
  if (/wicket|dismiss|out\b|how many out/.test(q))
    return {
      answer: `${totals.wickets} wicket${totals.wickets === 1 ? "" : "s"} have fallen.`,
      grounded: true,
      topic: "wickets",
    };
  if (/over\b|overs|run rate|rpo/.test(q)) {
    const o = Math.floor(totals.legal / 6),
      b = totals.legal % 6,
      rr = totals.legal ? totals.runs / (totals.legal / 6) : 0;
    return {
      answer: `${o}.${b} overs completed. Current run rate: ${rr.toFixed(2)}.`,
      grounded: true,
      topic: "overs",
    };
  }
  if (/last ball|latest ball|previous ball|what happened/.test(q)) {
    const b = balls[balls.length - 1];
    return {
      answer: `Ball ${b.over}.${b.ball}: ${b.batter} scored ${b.batterRuns}; ${b.runs} team run${b.runs === 1 ? "" : "s"}${b.wicket ? ", and a wicket fell" : ""}.`,
      grounded: true,
      topic: "last-ball",
    };
  }
  return { answer: REFUSAL, grounded: false, topic: "refused" };
}
