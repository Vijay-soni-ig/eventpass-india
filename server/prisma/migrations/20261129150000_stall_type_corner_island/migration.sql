-- Corner and island stalls (shown to exhibitors as stall types with their own price ladder).
ALTER TYPE "StallType" ADD VALUE IF NOT EXISTS 'corner';
ALTER TYPE "StallType" ADD VALUE IF NOT EXISTS 'island';
