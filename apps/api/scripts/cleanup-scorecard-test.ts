// Removes the verification test data injected into the ext: match.
import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();
async function main() {
  const matchId = "ext:88832356-0dba-478f-8bf6-9996b0f0f9b4";
  const players = await db.player.findMany({
    where: { id: { startsWith: `extp:${matchId}:` } },
    select: { id: true },
  });
  await db.matchPlayer.deleteMany({ where: { matchId } });
  await db.inningsSummary.deleteMany({ where: { matchId } });
  await db.player.deleteMany({
    where: { id: { in: players.map((p) => p.id) } },
  });
  console.log(
    `cleaned: ${players.length} test players removed from ${matchId}`,
  );
  process.exit(0);
}
main();
