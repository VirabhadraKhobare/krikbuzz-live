// One-off verification: run the real scorecard mapper against a payload in
// the exact shape CricketData's match_scorecard endpoint returns, then read
// back what the UI-facing endpoints would serve.
import { PrismaClient } from "@prisma/client";
import { syncMatchScorecard } from "../src/services/syncRealMatches.js";

const db = new PrismaClient();

// Sample payload mirroring cricapi v1 match_scorecard (batsman/batter naming).
const payload = [
  {
    inning: "Railways Inning 1",
    r: 245,
    w: 8,
    o: 42.3,
    batting: [
      {
        batsman: {
          name: "Pratham Singh",
          runs: { M: 88, B: 91, "4s": 9, "6s": 2, SR: 96.7 },
        },
        dismissiontext: "c Subramaniyan b Warrier",
      },
      {
        batter: {
          name: "Vivek Singh",
          runs: { M: 41, B: 38, "4s": 5, "6s": 1, SR: 107.89 },
        },
        dismissiontext: "b Warrier",
      },
      {
        batsman: {
          name: "Karan Sharma",
          runs: { M: 60, B: 55, "4s": 4, "6s": 2, SR: 109.09 },
        },
        batted: "not out",
      },
    ],
    bowling: [
      { bowler: { name: "K Kulasekara", O: "8", R: "44", W: "2", M: "0" } },
      { bowler: { name: "S Warrier", O: "9", R: "51", W: "3", M: "1" } },
    ],
  },
  {
    inning: "Tamil Nadu Inning 1",
    r: 241,
    w: 9,
    o: 43.1,
    batting: [
      {
        batsman: {
          name: "N Jagadeesan",
          runs: { M: 102, B: 104, "4s": 11, "6s": 1, SR: 98.08 },
        },
        batted: "not out",
      },
    ],
    bowling: [{ bowler: { name: "Karan Sharma", O: "9", R: 47, W: 4, M: 0 } }],
  },
];

async function main() {
  const matchId = "ext:88832356-0dba-478f-8bf6-9996b0f0f9b4";
  const m = await db.match.findUnique({ where: { id: matchId } });
  if (!m) {
    console.log("ext match not found in DB — run /api/matches first");
    process.exit(1);
  }
  await syncMatchScorecard(matchId, payload);
  const players = await db.matchPlayer.findMany({
    where: { matchId },
    include: { player: true },
    orderBy: { battingOrder: "asc" },
  });
  const innings = await db.inningsSummary.findMany({
    where: { matchId },
    orderBy: { inningsNo: "asc" },
  });
  console.log("=== InningsSummary ===");
  for (const i of innings)
    console.log(
      `${i.inningsNo}: ${i.battingTeam} ${i.runs}/${i.wickets} (${i.overs})`,
    );
  console.log("=== MatchPlayer (batters + bowlers) ===");
  for (const p of players)
    console.log(
      `${p.player.name} | runs=${p.runs} balls=${p.ballsFaced} 4s=${p.fours} 6s=${p.sixes} wkts=${p.wickets} econ=${p.economy} dismiss=${p.dismissalText}`,
    );
  process.exit(0);
}

main();
