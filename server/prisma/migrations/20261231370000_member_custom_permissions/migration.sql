-- Per-person permissions for organizer and exhibitor team members. Null keeps the role's default set.
ALTER TABLE "organizer_memberships" ADD COLUMN "customPermissions" JSONB;
ALTER TABLE "exhibitor_memberships" ADD COLUMN "customPermissions" JSONB;
