-- Which student fields the student sees on their own card (Students > Settings).
-- The card already showed the phone, email and father's name, so those start on it.
-- The date of birth never goes on it: a new phone asks for it (services/birthCheck.ts).
ALTER TABLE "StudentField" ADD COLUMN "onCard" BOOLEAN NOT NULL DEFAULT false;

UPDATE "StudentField" SET "onCard" = true WHERE "builtIn" IN ('phone', 'email', 'fatherName');
