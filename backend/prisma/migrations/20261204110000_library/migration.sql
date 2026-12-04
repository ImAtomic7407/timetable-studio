-- CreateEnum
CREATE TYPE "LibraryVisitState" AS ENUM ('IN', 'OUT', 'CANCELLED', 'NOT_SCANNED_OUT');

-- CreateTable
CREATE TABLE "LibraryGrant" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "minutes" INTEGER NOT NULL,
    "reason" TEXT,
    "byUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LibraryGrant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LibraryVisit" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "state" "LibraryVisitState" NOT NULL DEFAULT 'IN',
    "inAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "outAt" TIMESTAMP(3),
    "minutes" INTEGER,
    "inByUserId" TEXT,
    "outByUserId" TEXT,
    "cancelledByUserId" TEXT,
    "cancelledAt" TIMESTAMP(3),

    CONSTRAINT "LibraryVisit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LibraryDayFix" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "minutes" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "byUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "seq" SERIAL NOT NULL,

    CONSTRAINT "LibraryDayFix_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LibraryGrant_studentId_month_idx" ON "LibraryGrant"("studentId", "month");

-- CreateIndex
CREATE INDEX "LibraryVisit_studentId_day_idx" ON "LibraryVisit"("studentId", "day");

-- CreateIndex
CREATE INDEX "LibraryVisit_state_day_idx" ON "LibraryVisit"("state", "day");

-- CreateIndex
CREATE INDEX "LibraryDayFix_studentId_day_createdAt_idx" ON "LibraryDayFix"("studentId", "day", "createdAt");

-- AddForeignKey
ALTER TABLE "LibraryGrant" ADD CONSTRAINT "LibraryGrant_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LibraryVisit" ADD CONSTRAINT "LibraryVisit_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LibraryDayFix" ADD CONSTRAINT "LibraryDayFix_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- At most one visit in progress per student: two scans at the same moment start one visit.
CREATE UNIQUE INDEX "LibraryVisit_one_in" ON "LibraryVisit"("studentId") WHERE "state" = 'IN';

