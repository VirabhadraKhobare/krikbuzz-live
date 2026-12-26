import { describe, it, expect } from "vitest";
import {
  oversFromLegal,
  runsBucket,
  predictionPoints,
  inningsTotals,
  nextBallPosition,
  type BallLike,
} from "./scoring.js";
import { answerFromData } from "./ask.js";

const ball = (o: Partial<BallLike> = {}): BallLike => ({
  runs: 0,
  batterRuns: 0,
  extraRuns: 0,
  extraType: null,
  wicket: false,
  legal: true,
  ...o,
});

describe("overs display (M2)", () => {
  it("0 legal balls -> 0.0", () => expect(oversFromLegal(0)).toBe(0));
  it("6 legal balls -> 1.0", () => expect(oversFromLegal(6)).toBe(1));
  it("7 legal balls -> 1.1", () => expect(oversFromLegal(7)).toBeCloseTo(1.1));
  it("65 legal balls -> 10.5", () =>
    expect(oversFromLegal(65)).toBeCloseTo(10.5));
});

describe("next ball position (M2)", () => {
  it("first ball of match", () =>
    expect(nextBallPosition(0)).toEqual({ over: 1, ball: 1 }));
  it("wides/no-balls do not advance legal count", () => {
    // 3 legal + 2 wides => still ball 4 of over 1
    expect(nextBallPosition(3)).toEqual({ over: 1, ball: 4 });
  });
  it("over rolls after 6 legal balls", () =>
    expect(nextBallPosition(6)).toEqual({ over: 2, ball: 1 }));
});

describe("innings totals (M2)", () => {
  it("wides add team runs and extras but not legal balls", () => {
    const t = inningsTotals([
      ball({ runs: 1, batterRuns: 1 }),
      ball({
        runs: 1,
        batterRuns: 0,
        extraRuns: 1,
        extraType: "wide",
        legal: false,
      }),
      ball({ runs: 4, batterRuns: 4 }),
    ]);
    expect(t.runs).toBe(6);
    expect(t.legal).toBe(2);
    expect(t.extras).toBe(1);
    expect(t.wickets).toBe(0);
  });
  it("byes count as legal + team runs, not batter runs", () => {
    const t = inningsTotals([
      ball({ runs: 1, batterRuns: 0, extraRuns: 1, extraType: "bye" }),
    ]);
    expect(t.legal).toBe(1);
    expect(t.runs).toBe(1);
    expect(t.extras).toBe(1);
  });
  it("wickets are counted once per ball", () => {
    const t = inningsTotals([
      ball({ wicket: true }),
      ball({ wicket: true }),
      ball(),
    ]);
    expect(t.wickets).toBe(2);
  });
});

describe("prediction scoring (M4)", () => {
  it("exact bucket = 10", () =>
    expect(predictionPoints("0-5", runsBucket(5))).toBe(10));
  it("adjacent bucket = 3", () =>
    expect(predictionPoints("0-5", runsBucket(7))).toBe(3));
  it("two buckets away = 0", () =>
    expect(predictionPoints("0-5", runsBucket(11))).toBe(0));
  it("11+ is exact at 11", () =>
    expect(predictionPoints("11+", runsBucket(11))).toBe(10));
  it("bucket boundaries: 5->0-5, 6->6-10, 10->6-10, 11->11+", () => {
    expect(runsBucket(5)).toBe("0-5");
    expect(runsBucket(6)).toBe("6-10");
    expect(runsBucket(10)).toBe("6-10");
    expect(runsBucket(11)).toBe("11+");
  });
});

describe("Ask the Match grounding (M6)", () => {
  const balls = [
    {
      runs: 1,
      batterRuns: 1,
      wicket: false,
      legal: true,
      over: 1,
      ball: 1,
      batter: "Rohit",
      bowler: "Starc",
      innings: 1,
    },
    {
      runs: 4,
      batterRuns: 4,
      wicket: false,
      legal: true,
      over: 1,
      ball: 2,
      batter: "Rohit",
      bowler: "Starc",
      innings: 1,
    },
    {
      runs: 6,
      batterRuns: 6,
      wicket: false,
      legal: true,
      over: 1,
      ball: 3,
      batter: "Gill",
      bowler: "Starc",
      innings: 1,
    },
    {
      runs: 0,
      batterRuns: 0,
      wicket: true,
      legal: true,
      over: 1,
      ball: 4,
      batter: "Gill",
      bowler: "Starc",
      innings: 1,
    },
  ];

  it("answers top scorer from data", () => {
    const r = answerFromData("who is the top scorer?", balls);
    expect(r.grounded).toBe(true);
    expect(r.answer).toContain("Gill");
    expect(r.answer).toContain("6");
  });
  it("answers total score from data", () => {
    const r = answerFromData("what is the score?", balls);
    expect(r.grounded).toBe(true);
    expect(r.answer).toContain("11");
    expect(r.answer).toContain("1 wicket");
  });
  it("refuses questions the data cannot answer", () => {
    const r = answerFromData("who will win the election?", balls);
    expect(r.grounded).toBe(false);
    expect(r.topic).toBe("refused");
  });
  it("refuses to invent player stats not in the data", () => {
    const r = answerFromData("what is Dhoni's strike rate today?", balls);
    expect(r.grounded).toBe(false);
  });
  it("says there is no data when the match has no balls", () => {
    const r = answerFromData("what is the score?", []);
    expect(r.topic).toBe("no-data");
  });
});
