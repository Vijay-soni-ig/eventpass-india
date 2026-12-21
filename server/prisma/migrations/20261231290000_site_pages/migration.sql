-- Editable replacement text for the legal pages, with a revision history.
CREATE TABLE "site_pages" (
    "slug" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_user_id" TEXT NOT NULL,

    CONSTRAINT "site_pages_pkey" PRIMARY KEY ("slug")
);

CREATE TABLE "site_page_revisions" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "edited_by_user_id" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "site_page_revisions_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "site_page_revisions_slug_created_at_idx" ON "site_page_revisions"("slug", "created_at");
