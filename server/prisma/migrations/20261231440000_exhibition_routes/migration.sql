-- A visitor's "My route" through an exhibition: the stalls they want to visit.
CREATE TABLE "exhibition_routes" (
    "id" TEXT NOT NULL,
    "exhibitionId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "stallIds" TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "exhibition_routes_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "exhibition_routes_exhibitionId_userId_key" ON "exhibition_routes"("exhibitionId", "userId");
CREATE INDEX "exhibition_routes_userId_idx" ON "exhibition_routes"("userId");

ALTER TABLE "exhibition_routes" ADD CONSTRAINT "exhibition_routes_exhibitionId_fkey" FOREIGN KEY ("exhibitionId") REFERENCES "exhibitions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "exhibition_routes" ADD CONSTRAINT "exhibition_routes_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
