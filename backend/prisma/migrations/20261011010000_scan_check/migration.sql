-- The check a teacher makes on each scan: the student's photo, full name and
-- father's name (docs/design-class-attendance.md, "The scan check").

ALTER TABLE "Student" ADD COLUMN "fatherName" TEXT;
-- Which QR code of the student is good; a new code (lost card) moves it on.
ALTER TABLE "Student" ADD COLUMN "codeIssue" INTEGER NOT NULL DEFAULT 1;

CREATE TABLE "StudentPhoto" (
    "studentId" TEXT NOT NULL,
    "bytes" BYTEA NOT NULL,
    "mime" TEXT NOT NULL,
    "updatedByUserId" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "StudentPhoto_pkey" PRIMARY KEY ("studentId")
);
ALTER TABLE "StudentPhoto" ADD CONSTRAINT "StudentPhoto_studentId_fkey"
  FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- Only the three picture kinds the server checks for are ever kept.
ALTER TABLE "StudentPhoto" ADD CONSTRAINT "StudentPhoto_mime_check"
  CHECK ("mime" IN ('image/jpeg', 'image/png', 'image/webp'));

-- The father's name joins the built-in details: private like the others.
INSERT INTO "StudentField" ("id", "builtIn", "label", "kind", "rules", "order", "private", "updatedAt")
VALUES (gen_random_uuid()::text, 'fatherName', 'Father''s name', 'TEXT', '{"chars":"any","maxLength":100,"lines":"one"}', 7, true, CURRENT_TIMESTAMP)
ON CONFLICT ("builtIn") DO NOTHING;
