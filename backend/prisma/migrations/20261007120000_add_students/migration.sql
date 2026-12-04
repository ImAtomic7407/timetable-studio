-- Students: a roll number, a real class (Section), a status, and the classes they have been in.

-- CreateEnum
CREATE TYPE "StudentStatus" AS ENUM ('ACTIVE', 'LEFT', 'PASSED_OUT');

-- CreateEnum
CREATE TYPE "PlacementEnd" AS ENUM ('MOVED', 'LEFT', 'PASSED_OUT');

-- AlterTable
ALTER TABLE "Section" ADD COLUMN "retiredAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "QrCredential" ADD COLUMN "keyVersion" INTEGER;

-- CreateTable
CREATE TABLE "Student" (
    "id" TEXT NOT NULL,
    "rollNo" TEXT NOT NULL,
    "admissionYear" INTEGER NOT NULL,
    "serial" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "sectionId" TEXT NOT NULL,
    "status" "StudentStatus" NOT NULL DEFAULT 'ACTIVE',
    "statusOn" DATE,
    "statusReason" TEXT,
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Student_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StudentPlacement" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "sectionId" TEXT NOT NULL,
    "fromDay" DATE NOT NULL,
    "toDay" DATE,
    "endReason" "PlacementEnd",

    CONSTRAINT "StudentPlacement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Student_rollNo_key" ON "Student"("rollNo");

-- CreateIndex
CREATE UNIQUE INDEX "Student_userId_key" ON "Student"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "Student_admissionYear_serial_key" ON "Student"("admissionYear", "serial");

-- CreateIndex
CREATE INDEX "Student_status_sectionId_admissionYear_serial_idx" ON "Student"("status", "sectionId", "admissionYear", "serial");

-- CreateIndex
CREATE INDEX "StudentPlacement_studentId_idx" ON "StudentPlacement"("studentId");

-- CreateIndex
CREATE INDEX "StudentPlacement_sectionId_fromDay_idx" ON "StudentPlacement"("sectionId", "fromDay");

-- AddForeignKey
ALTER TABLE "Student" ADD CONSTRAINT "Student_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "Section"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Student" ADD CONSTRAINT "Student_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentPlacement" ADD CONSTRAINT "StudentPlacement_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentPlacement" ADD CONSTRAINT "StudentPlacement_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "Section"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The audit page asks for one kind of action, newest first, a page at a time;
-- a card or a student's history asks for one target.
-- DropIndex
DROP INDEX "AuditLog_action_idx";

-- CreateIndex
CREATE INDEX "AuditLog_action_createdAt_idx" ON "AuditLog"("action", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_targetType_targetId_createdAt_idx" ON "AuditLog"("targetType", "targetId", "createdAt");

-- Student accounts. `npm start` does not run the seed, so what a running system
-- needs is put here: the permission, the locked `student` role, and the grants.
INSERT INTO "Permission" ("key", "description", "category", "createdAt")
VALUES ('students.accounts', 'Give students sign-in cards, reset their passwords and view the system as them', 'Students', CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "Role" ("id", "key", "name", "description", "isSystem", "createdAt", "updatedAt")
VALUES ('role-student', 'student', 'Student', 'A student''s own sign-in. Holds no staff permission, ever.', false, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionKey")
SELECT r."id", 'students.accounts' FROM "Role" r WHERE r."key" IN ('dev', 'registrar')
ON CONFLICT DO NOTHING;
