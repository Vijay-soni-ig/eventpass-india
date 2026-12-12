-- Languages an event is held in: a global list managed by platform admins, several per event.
-- CreateTable
CREATE TABLE "event_languages" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "event_languages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "_EventLanguages" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,

    CONSTRAINT "_EventLanguages_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateIndex
CREATE UNIQUE INDEX "event_languages_slug_key" ON "event_languages"("slug");

-- CreateIndex
CREATE INDEX "event_languages_active_sortOrder_idx" ON "event_languages"("active", "sortOrder");

-- CreateIndex
CREATE INDEX "_EventLanguages_B_index" ON "_EventLanguages"("B");

-- AddForeignKey
ALTER TABLE "_EventLanguages" ADD CONSTRAINT "_EventLanguages_A_fkey" FOREIGN KEY ("A") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_EventLanguages" ADD CONSTRAINT "_EventLanguages_B_fkey" FOREIGN KEY ("B") REFERENCES "event_languages"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Starter languages: English and the most widely spoken Indian languages. Platform admins
-- add, rename, reorder or archive them on the Event languages page. Idempotent by slug.
INSERT INTO "event_languages" ("id", "name", "slug", "active", "sortOrder", "createdAt", "updatedAt")
SELECT 'lang_' || md5(v.slug), v.name, v.slug, true, v.sort_order, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM (VALUES
  ('english', 'English', 10),
  ('hindi', 'Hindi', 20),
  ('bengali', 'Bengali', 30),
  ('marathi', 'Marathi', 40),
  ('telugu', 'Telugu', 50),
  ('tamil', 'Tamil', 60),
  ('gujarati', 'Gujarati', 70),
  ('kannada', 'Kannada', 80),
  ('malayalam', 'Malayalam', 90),
  ('punjabi', 'Punjabi', 100),
  ('odia', 'Odia', 110),
  ('urdu', 'Urdu', 120)
) AS v(slug, name, sort_order)
ON CONFLICT ("slug") DO NOTHING;
