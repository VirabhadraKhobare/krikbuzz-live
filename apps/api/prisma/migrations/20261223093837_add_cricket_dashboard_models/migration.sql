/*
  Warnings:

  - The `status` column on the `Match` table would be dropped and recreated. This will lead to data loss if there is data in the column.

*/
-- CreateEnum
CREATE TYPE "MatchStatus" AS ENUM ('LIVE', 'UPCOMING', 'COMPLETED');

-- CreateEnum
CREATE TYPE "MatchFormat" AS ENUM ('TEST', 'ODI', 'T20', 'FRANCHISE');

-- CreateEnum
CREATE TYPE "PlayerRole" AS ENUM ('BATTER', 'BOWLER', 'ALL_ROUNDER', 'WICKET_KEEPER');

-- AlterTable
ALTER TABLE "Match" ADD COLUMN     "battingTeam" TEXT,
ADD COLUMN     "city" TEXT,
ADD COLUMN     "country" TEXT,
ADD COLUMN     "currentRunRate" DOUBLE PRECISION,
ADD COLUMN     "currentStatusText" TEXT,
ADD COLUMN     "featured" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "format" "MatchFormat" NOT NULL DEFAULT 'T20',
ADD COLUMN     "recentOvers" TEXT,
ADD COLUMN     "requiredRunRate" DOUBLE PRECISION,
ADD COLUMN     "result" TEXT,
ADD COLUMN     "series" TEXT,
ADD COLUMN     "startTime" TIMESTAMP(3),
ADD COLUMN     "statusText" TEXT,
ADD COLUMN     "target" INTEGER,
ADD COLUMN     "teamAOvers" DOUBLE PRECISION,
ADD COLUMN     "teamAScore" INTEGER,
ADD COLUMN     "teamAShort" TEXT,
ADD COLUMN     "teamAWickets" INTEGER,
ADD COLUMN     "teamBOvers" DOUBLE PRECISION,
ADD COLUMN     "teamBScore" INTEGER,
ADD COLUMN     "teamBShort" TEXT,
ADD COLUMN     "teamBWickets" INTEGER,
ADD COLUMN     "toss" TEXT,
ADD COLUMN     "venue" TEXT,
DROP COLUMN "status",
ADD COLUMN     "status" "MatchStatus" NOT NULL DEFAULT 'LIVE';

-- CreateTable
CREATE TABLE "Player" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "shortName" TEXT,
    "role" "PlayerRole" NOT NULL,
    "isCaptain" BOOLEAN NOT NULL DEFAULT false,
    "country" TEXT,

    CONSTRAINT "Player_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MatchPlayer" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "playerId" TEXT NOT NULL,
    "teamSide" TEXT NOT NULL,
    "isPlayingXI" BOOLEAN NOT NULL DEFAULT true,
    "battingOrder" INTEGER,
    "runs" INTEGER NOT NULL DEFAULT 0,
    "ballsFaced" INTEGER NOT NULL DEFAULT 0,
    "fours" INTEGER NOT NULL DEFAULT 0,
    "sixes" INTEGER NOT NULL DEFAULT 0,
    "wickets" INTEGER NOT NULL DEFAULT 0,
    "oversBowled" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "runsConceded" INTEGER NOT NULL DEFAULT 0,
    "maidens" INTEGER NOT NULL DEFAULT 0,
    "economy" DOUBLE PRECISION,
    "strikeRate" DOUBLE PRECISION,
    "dismissalText" TEXT,
    "isOut" BOOLEAN NOT NULL DEFAULT false,
    "isOnStrike" BOOLEAN NOT NULL DEFAULT false,
    "isNonStriker" BOOLEAN NOT NULL DEFAULT false,
    "isCurrentBowler" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "MatchPlayer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InningsSummary" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "inningsNo" INTEGER NOT NULL,
    "battingTeam" TEXT NOT NULL,
    "bowlingTeam" TEXT NOT NULL,
    "runs" INTEGER NOT NULL DEFAULT 0,
    "wickets" INTEGER NOT NULL DEFAULT 0,
    "overs" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "extras" INTEGER NOT NULL DEFAULT 0,
    "target" INTEGER,
    "fallOfWickets" TEXT,

    CONSTRAINT "InningsSummary_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MatchPlayer_matchId_teamSide_idx" ON "MatchPlayer"("matchId", "teamSide");

-- CreateIndex
CREATE UNIQUE INDEX "MatchPlayer_matchId_playerId_key" ON "MatchPlayer"("matchId", "playerId");

-- CreateIndex
CREATE UNIQUE INDEX "InningsSummary_matchId_inningsNo_key" ON "InningsSummary"("matchId", "inningsNo");

-- AddForeignKey
ALTER TABLE "MatchPlayer" ADD CONSTRAINT "MatchPlayer_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MatchPlayer" ADD CONSTRAINT "MatchPlayer_playerId_fkey" FOREIGN KEY ("playerId") REFERENCES "Player"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InningsSummary" ADD CONSTRAINT "InningsSummary_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;
