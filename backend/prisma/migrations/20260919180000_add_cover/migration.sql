-- CreateTable
CREATE TABLE "CoverSettings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "teachesClass" INTEGER NOT NULL DEFAULT 50,
    "workload" INTEGER NOT NULL DEFAULT 25,
    "sameSubject" INTEGER NOT NULL DEFAULT 15,
    "sameStream" INTEGER NOT NULL DEFAULT 10,
    "heavyAt" INTEGER NOT NULL DEFAULT 3,
    "updatedByUserId" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CoverSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CoverAssignment" (
    "id" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "period" INTEGER NOT NULL,
    "sectionId" TEXT NOT NULL,
    "absentKey" TEXT NOT NULL,
    "absentName" TEXT NOT NULL,
    "coverKey" TEXT NOT NULL,
    "coverName" TEXT NOT NULL,
    "assignedByUserId" TEXT,
    "releasedAt" TIMESTAMP(3),
    "releaseReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CoverAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CoverAssignment_date_idx" ON "CoverAssignment"("date");

-- CreateIndex
CREATE INDEX "CoverAssignment_date_absentKey_idx" ON "CoverAssignment"("date", "absentKey");
