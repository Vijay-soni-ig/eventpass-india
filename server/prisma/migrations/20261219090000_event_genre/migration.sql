-- Optional genre on an event: an active sub-category of the event's category (Music -> Bollywood).
ALTER TABLE "events" ADD COLUMN "genreId" TEXT;
CREATE INDEX "events_genreId_idx" ON "events"("genreId");
ALTER TABLE "events" ADD CONSTRAINT "events_genreId_fkey" FOREIGN KEY ("genreId") REFERENCES "event_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Starter genres under the consumer categories, so organizers and the public Genre filter have
-- something from day one. Platform admins edit them on the Event categories page like any other
-- sub-category. Idempotent: a slug that already exists is left untouched, and a parent that was
-- renamed away from its slug, or deleted, simply gets no starter genres.
INSERT INTO "event_categories" ("id", "name", "slug", "parentCategoryId", "active", "sortOrder", "createdAt", "updatedAt")
SELECT 'gen_' || md5(p.slug || '-' || v.slug), v.name, p.slug || '-' || v.slug, p.id, true, v.sort_order, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM (VALUES
  ('music', 'bollywood', 'Bollywood', 10),
  ('music', 'indian-classical', 'Indian Classical', 20),
  ('music', 'sufi-and-ghazal', 'Sufi & Ghazal', 30),
  ('music', 'devotional', 'Devotional', 40),
  ('music', 'folk', 'Folk', 50),
  ('music', 'rock', 'Rock', 60),
  ('music', 'pop', 'Pop', 70),
  ('music', 'hip-hop-and-rap', 'Hip-Hop & Rap', 80),
  ('music', 'edm-and-electronic', 'EDM & Electronic', 90),
  ('music', 'jazz-and-blues', 'Jazz & Blues', 100),
  ('music', 'indie', 'Indie', 110),
  ('concerts', 'bollywood', 'Bollywood', 10),
  ('concerts', 'indian-classical', 'Indian Classical', 20),
  ('concerts', 'sufi-and-ghazal', 'Sufi & Ghazal', 30),
  ('concerts', 'devotional', 'Devotional', 40),
  ('concerts', 'folk', 'Folk', 50),
  ('concerts', 'rock', 'Rock', 60),
  ('concerts', 'pop', 'Pop', 70),
  ('concerts', 'hip-hop-and-rap', 'Hip-Hop & Rap', 80),
  ('concerts', 'edm-and-electronic', 'EDM & Electronic', 90),
  ('concerts', 'jazz-and-blues', 'Jazz & Blues', 100),
  ('concerts', 'indie', 'Indie', 110),
  ('comedy', 'stand-up', 'Stand-up', 10),
  ('comedy', 'improv', 'Improv', 20),
  ('comedy', 'sketch', 'Sketch', 30),
  ('comedy', 'open-mic', 'Open Mic', 40),
  ('theatre-and-performing-arts', 'drama', 'Drama', 10),
  ('theatre-and-performing-arts', 'musical', 'Musical', 20),
  ('theatre-and-performing-arts', 'dance', 'Dance', 30),
  ('theatre-and-performing-arts', 'poetry-and-spoken-word', 'Poetry & Spoken Word', 40),
  ('theatre-and-performing-arts', 'childrens-theatre', 'Children''s Theatre', 50),
  ('film-and-entertainment', 'screening', 'Screening', 10),
  ('film-and-entertainment', 'film-festival', 'Film Festival', 20),
  ('film-and-entertainment', 'documentary', 'Documentary', 30),
  ('film-and-entertainment', 'anime', 'Anime', 40),
  ('sports-and-gaming', 'cricket', 'Cricket', 10),
  ('sports-and-gaming', 'football', 'Football', 20),
  ('sports-and-gaming', 'running-and-marathon', 'Running & Marathon', 30),
  ('sports-and-gaming', 'cycling', 'Cycling', 40),
  ('sports-and-gaming', 'fitness', 'Fitness', 50),
  ('sports-and-gaming', 'board-games', 'Board Games', 60),
  ('sports-and-gaming', 'video-gaming', 'Video Gaming', 70),
  ('festivals', 'music-festival', 'Music Festival', 10),
  ('festivals', 'food-festival', 'Food Festival', 20),
  ('festivals', 'cultural-festival', 'Cultural Festival', 30),
  ('festivals', 'literature-festival', 'Literature Festival', 40),
  ('technology', 'ai-and-data', 'AI & Data', 10),
  ('technology', 'web-and-mobile', 'Web & Mobile', 20),
  ('technology', 'cloud-and-devops', 'Cloud & DevOps', 30),
  ('technology', 'cybersecurity', 'Cybersecurity', 40),
  ('technology', 'blockchain-and-web3', 'Blockchain & Web3', 50),
  ('food-and-beverage', 'tasting', 'Tasting', 10),
  ('food-and-beverage', 'cooking-class', 'Cooking Class', 20),
  ('food-and-beverage', 'wine-and-spirits', 'Wine & Spirits', 30),
  ('food-and-beverage', 'coffee-and-tea', 'Coffee & Tea', 40)
) AS v(parent_slug, slug, name, sort_order)
JOIN "event_categories" AS p ON p."slug" = v.parent_slug AND p."parentCategoryId" IS NULL
ON CONFLICT ("slug") DO NOTHING;
