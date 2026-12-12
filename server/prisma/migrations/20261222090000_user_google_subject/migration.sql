-- Google sign-in: the Google account id, so a returning user is matched by it and not only by email.
ALTER TABLE "users" ADD COLUMN "googleSubject" TEXT;
CREATE UNIQUE INDEX "users_googleSubject_key" ON "users"("googleSubject");
