-- How the app looks to each person, kept on the account (light, dark or auto = follow the device).
ALTER TABLE "User" ADD COLUMN "theme" TEXT NOT NULL DEFAULT 'auto';
