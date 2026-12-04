-- A kiosk face must pass the live-person check: on by default, and switched on
-- where it was left off (security review, 2026-10-10).
ALTER TABLE "FaceSettings" ALTER COLUMN "livenessRequired" SET DEFAULT true;
UPDATE "FaceSettings" SET "livenessRequired" = true;
