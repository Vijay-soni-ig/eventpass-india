-- What a business exhibits, in its own words ("LED lighting, Solar panels"). Shown to visitors on hall maps and in
-- exhibitor lists; null until the business fills it in.
ALTER TABLE "exhibitor_businesses" ADD COLUMN "products" VarChar(400);
