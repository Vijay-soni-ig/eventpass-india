-- Clicks on a homepage banner, so the organizer who paid for it can see how it did.
ALTER TABLE "homepage_banners" ADD COLUMN "clickCount" INTEGER NOT NULL DEFAULT 0;
