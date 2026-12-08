CREATE TABLE "early_access_signups" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT,
    "role" TEXT NOT NULL,
    "city" TEXT,
    "organization" TEXT,
    "source" TEXT NOT NULL DEFAULT 'coming_soon_page',
    "consent" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "early_access_signups_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "early_access_signups_email_key" ON "early_access_signups"("email");
CREATE INDEX "early_access_signups_role_created_at_idx" ON "early_access_signups"("role", "created_at");
