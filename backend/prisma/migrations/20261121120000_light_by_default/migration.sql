-- Light is the default look everywhere (2026-11-21). Accounts still on the old default
-- ("auto", follow the device) move to light; anyone can pick dark or auto again in Settings.
ALTER TABLE "User" ALTER COLUMN "theme" SET DEFAULT 'light';
UPDATE "User" SET "theme" = 'light' WHERE "theme" = 'auto';
