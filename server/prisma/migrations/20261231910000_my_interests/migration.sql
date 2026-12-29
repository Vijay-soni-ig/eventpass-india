-- CreateEnum
CREATE TYPE "EventInterestChoice" AS ENUM ('INTERESTED', 'GOING', 'NOT_FOR_ME');

-- AlterTable: everyone who already said "I'm interested" stays interested.
ALTER TABLE "event_interests" ADD COLUMN     "choice" "EventInterestChoice" NOT NULL DEFAULT 'INTERESTED';

-- AlterTable
ALTER TABLE "visitor_preferences" ADD COLUMN     "lookingFor" TEXT[] DEFAULT ARRAY[]::TEXT[];
