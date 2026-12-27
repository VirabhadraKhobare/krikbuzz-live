// One-off: the demo match accumulated corrupt state (overs far beyond the
// legal-ball count after multiple simulator restarts with different
// algorithms). Reset its balls, predictions, chat and player stats so the
// simulator can rebuild a coherent feed.
import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();
await db.prediction.deleteMany({ where: { matchId: "demo" } });
await db.chatMessage.deleteMany({ where: { matchId: "demo" } });
await db.ball.deleteMany({ where: { matchId: "demo" } });
await db.matchPlayer.deleteMany({ where: { matchId: "demo" } });
await db.inningsSummary.deleteMany({ where: { matchId: "demo" } });
await db.match.update({
  where: { id: "demo" },
  data: { nextSeq: 1, innings: 1, target: null, result: null, status: "LIVE" },
});
console.log("demo match reset");
await db.$disconnect();
