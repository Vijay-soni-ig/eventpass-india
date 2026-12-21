-- Platform staff with limited access. super_admin keeps full control; these two see the admin area but can only
-- act on support tickets (support) or on money (finance). See lib/platformRoles.ts.
ALTER TYPE "PlatformRole" ADD VALUE IF NOT EXISTS 'support';
ALTER TYPE "PlatformRole" ADD VALUE IF NOT EXISTS 'finance';
