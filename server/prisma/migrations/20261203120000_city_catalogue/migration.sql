-- Platform city catalogue for landmark tiles. Additive only (new table), safe to deploy before the app.
CREATE TABLE "cities" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "state" TEXT,
    "aliases" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "image_url" TEXT,
    "image_small_url" TEXT,
    "image_alt" TEXT,
    "image_credit" TEXT,
    "image_source_url" TEXT,
    "image_licence" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "featured" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cities_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "cities_slug_key" ON "cities"("slug");
CREATE INDEX "cities_active_sort_order_idx" ON "cities"("active", "sort_order");

-- Starter list. Photos are self-hosted under public/cities (Unsplash License, credits stored per row).
-- Cities without a photo show a designed fallback until a Super Admin uploads one.
INSERT INTO "cities" ("id","name","slug","state","aliases","image_url","image_small_url","image_alt","image_credit","image_source_url","image_licence","active","featured","sort_order","created_at","updated_at") VALUES
  (gen_random_uuid()::text, 'Mumbai', 'mumbai', 'Maharashtra', ARRAY['bombay']::TEXT[], '/cities/mumbai-960.webp', '/cities/mumbai-480.webp', 'Gateway of India in Mumbai reflected in a monsoon puddle', 'Parth Vyas', 'https://unsplash.com/photos/J4Ui2ch3oRU', 'Unsplash License', true, true, 10, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Delhi', 'delhi', 'Delhi', ARRAY['new delhi']::TEXT[], '/cities/delhi-960.webp', '/cities/delhi-480.webp', 'India Gate in New Delhi at sunrise with birds in the sky', 'Swipe', 'https://unsplash.com/photos/PHqd7WAr1lc', 'Unsplash License', true, true, 20, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Bengaluru', 'bengaluru', 'Karnataka', ARRAY['bangalore']::TEXT[], '/cities/bengaluru-960.webp', '/cities/bengaluru-480.webp', 'Vidhana Soudha, the state legislature building in Bengaluru', 'Chinmay Dhope', 'https://unsplash.com/photos/samuY3nlzSY', 'Unsplash License', true, true, 30, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Hyderabad', 'hyderabad', 'Telangana', ARRAY[]::TEXT[], '/cities/hyderabad-960.webp', '/cities/hyderabad-480.webp', 'Charminar monument with four minarets in Hyderabad', 'Swipe', 'https://unsplash.com/photos/F-LVLE4r7sA', 'Unsplash License', true, true, 40, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Jaipur', 'jaipur', 'Rajasthan', ARRAY[]::TEXT[], '/cities/jaipur-960.webp', '/cities/jaipur-480.webp', 'Hawa Mahal palace facade with red sandstone windows in Jaipur', 'Abhishek R', 'https://unsplash.com/photos/sT9zI42WgAc', 'Unsplash License', true, true, 50, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Chennai', 'chennai', 'Tamil Nadu', ARRAY['madras']::TEXT[], NULL, NULL, NULL, NULL, NULL, NULL, true, false, 60, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Kolkata', 'kolkata', 'West Bengal', ARRAY['calcutta']::TEXT[], NULL, NULL, NULL, NULL, NULL, NULL, true, false, 70, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Pune', 'pune', 'Maharashtra', ARRAY[]::TEXT[], NULL, NULL, NULL, NULL, NULL, NULL, true, false, 80, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Ahmedabad', 'ahmedabad', 'Gujarat', ARRAY[]::TEXT[], NULL, NULL, NULL, NULL, NULL, NULL, true, false, 90, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Kochi', 'kochi', 'Kerala', ARRAY['cochin']::TEXT[], NULL, NULL, NULL, NULL, NULL, NULL, true, false, 100, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Goa', 'goa', 'Goa', ARRAY['panaji','panjim']::TEXT[], NULL, NULL, NULL, NULL, NULL, NULL, true, false, 110, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'Gandhinagar', 'gandhinagar', 'Gujarat', ARRAY[]::TEXT[], NULL, NULL, NULL, NULL, NULL, NULL, true, false, 120, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("slug") DO NOTHING;
