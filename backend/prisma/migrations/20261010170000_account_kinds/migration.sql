-- One account table, three "whose account is it" tables.
--
-- User stays the single sign-in table (sessions, audit, cards, face sign-in and
-- roles hang off it) and gains a `kind`. Who the account belongs to moves out
-- of User.teacherId and Student.userId into TeacherAccount and StudentAccount;
-- every other account gets a row in the new Staff table and a StaffAccount.
-- Usernames, passwords, sessions and cards are untouched.

CREATE TYPE "AccountKind" AS ENUM ('STAFF', 'TEACHER', 'STUDENT');
CREATE TYPE "StaffStatus" AS ENUM ('CURRENT', 'LEFT');

ALTER TABLE "Role" ADD COLUMN "forKind" "AccountKind";
UPDATE "Role" SET "forKind" = 'TEACHER' WHERE "key" = 'teacher';
UPDATE "Role" SET "forKind" = 'STUDENT' WHERE "key" = 'student';

-- An account tied to both a teacher and a student cannot be sorted into one
-- kind without losing a link: stop here so a person decides.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "User" u JOIN "Student" s ON s."userId" = u."id" WHERE u."teacherId" IS NOT NULL) THEN
    RAISE EXCEPTION 'An account is linked to both a teacher and a student; unlink one before migrating';
  END IF;
END $$;

ALTER TABLE "User" ADD COLUMN "kind" "AccountKind";
UPDATE "User" SET "kind" = 'TEACHER' WHERE "teacherId" IS NOT NULL;
UPDATE "User" u SET "kind" = 'STUDENT' FROM "Student" s WHERE s."userId" = u."id";
UPDATE "User" SET "kind" = 'STAFF' WHERE "kind" IS NULL;
ALTER TABLE "User" ALTER COLUMN "kind" SET NOT NULL;
CREATE UNIQUE INDEX "User_id_kind_key" ON "User"("id", "kind");
CREATE INDEX "User_kind_username_idx" ON "User"("kind", "username");

CREATE TABLE "Staff" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "designation" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "status" "StaffStatus" NOT NULL DEFAULT 'CURRENT',
    "leftOn" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Staff_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "Staff_left_check" CHECK (("status" = 'LEFT') = ("leftOn" IS NOT NULL))
);
CREATE INDEX "Staff_status_name_idx" ON "Staff"("status", "name");

CREATE TABLE "StaffAccount" (
    "userId" TEXT NOT NULL,
    "kind" "AccountKind" NOT NULL DEFAULT 'STAFF',
    "staffId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StaffAccount_pkey" PRIMARY KEY ("userId"),
    CONSTRAINT "StaffAccount_kind_check" CHECK ("kind" = 'STAFF')
);
CREATE TABLE "TeacherAccount" (
    "userId" TEXT NOT NULL,
    "kind" "AccountKind" NOT NULL DEFAULT 'TEACHER',
    "teacherId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TeacherAccount_pkey" PRIMARY KEY ("userId"),
    CONSTRAINT "TeacherAccount_kind_check" CHECK ("kind" = 'TEACHER')
);
CREATE TABLE "StudentAccount" (
    "userId" TEXT NOT NULL,
    "kind" "AccountKind" NOT NULL DEFAULT 'STUDENT',
    "studentId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StudentAccount_pkey" PRIMARY KEY ("userId"),
    CONSTRAINT "StudentAccount_kind_check" CHECK ("kind" = 'STUDENT')
);

CREATE UNIQUE INDEX "StaffAccount_staffId_key" ON "StaffAccount"("staffId");
CREATE UNIQUE INDEX "StaffAccount_userId_kind_key" ON "StaffAccount"("userId", "kind");
CREATE UNIQUE INDEX "TeacherAccount_teacherId_key" ON "TeacherAccount"("teacherId");
CREATE UNIQUE INDEX "TeacherAccount_userId_kind_key" ON "TeacherAccount"("userId", "kind");
CREATE UNIQUE INDEX "StudentAccount_studentId_key" ON "StudentAccount"("studentId");
CREATE UNIQUE INDEX "StudentAccount_userId_kind_key" ON "StudentAccount"("userId", "kind");

-- The pair foreign keys: a link row's kind must equal its account's kind, and
-- each link table's CHECK fixes that kind, so a teacher link can only point at
-- a TEACHER account. Changing an account's kind cascades into its link row and
-- is then refused by that CHECK.
ALTER TABLE "StaffAccount" ADD CONSTRAINT "StaffAccount_userId_kind_fkey" FOREIGN KEY ("userId", "kind") REFERENCES "User"("id", "kind") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StaffAccount" ADD CONSTRAINT "StaffAccount_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "Staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TeacherAccount" ADD CONSTRAINT "TeacherAccount_userId_kind_fkey" FOREIGN KEY ("userId", "kind") REFERENCES "User"("id", "kind") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TeacherAccount" ADD CONSTRAINT "TeacherAccount_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "Teacher"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StudentAccount" ADD CONSTRAINT "StudentAccount_userId_kind_fkey" FOREIGN KEY ("userId", "kind") REFERENCES "User"("id", "kind") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StudentAccount" ADD CONSTRAINT "StudentAccount_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Move the links across.
INSERT INTO "TeacherAccount" ("userId", "teacherId")
  SELECT "id", "teacherId" FROM "User" WHERE "teacherId" IS NOT NULL;
INSERT INTO "StudentAccount" ("userId", "studentId")
  SELECT "userId", "id" FROM "Student" WHERE "userId" IS NOT NULL;
INSERT INTO "Staff" ("id", "name", "status", "leftOn", "createdAt", "updatedAt")
  SELECT 'staff_' || "id", "name",
         CASE WHEN "isActive" THEN 'CURRENT'::"StaffStatus" ELSE 'LEFT'::"StaffStatus" END,
         CASE WHEN "isActive" THEN NULL ELSE "updatedAt"::date END,
         "createdAt", CURRENT_TIMESTAMP
  FROM "User" WHERE "kind" = 'STAFF';
INSERT INTO "StaffAccount" ("userId", "staffId")
  SELECT "id", 'staff_' || "id" FROM "User" WHERE "kind" = 'STAFF';

-- And drop the old ones.
ALTER TABLE "User" DROP CONSTRAINT "User_teacherId_fkey";
DROP INDEX "User_teacherId_key";
ALTER TABLE "User" DROP COLUMN "teacherId";
ALTER TABLE "Student" DROP CONSTRAINT "Student_userId_fkey";
DROP INDEX "Student_userId_key";
ALTER TABLE "Student" DROP COLUMN "userId";
