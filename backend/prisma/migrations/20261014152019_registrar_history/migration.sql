-- CreateEnum
CREATE TYPE "EditAccess" AS ENUM ('OPEN', 'LISTED');

-- AlterTable
ALTER TABLE "Timetable" ADD COLUMN     "editAccess" "EditAccess" NOT NULL DEFAULT 'OPEN';

-- CreateTable
CREATE TABLE "TimetableEditor" (
    "timetableId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "addedById" TEXT,

    CONSTRAINT "TimetableEditor_pkey" PRIMARY KEY ("timetableId","userId")
);

-- CreateTable
CREATE TABLE "ChangeSet" (
    "id" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actorId" TEXT,
    "actorName" TEXT NOT NULL,
    "area" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "targetId" TEXT,
    "undoOfId" TEXT,
    "undoneAt" TIMESTAMP(3),
    "undoneById" TEXT,
    "undoneByName" TEXT,

    CONSTRAINT "ChangeSet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChangeItem" (
    "id" TEXT NOT NULL,
    "setId" TEXT NOT NULL,
    "table" TEXT NOT NULL,
    "rowKey" TEXT NOT NULL,
    "part" TEXT NOT NULL DEFAULT 'row',
    "before" JSONB,
    "after" JSONB,

    CONSTRAINT "ChangeItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TimetableEditor_userId_idx" ON "TimetableEditor"("userId");

-- CreateIndex
CREATE INDEX "ChangeSet_at_idx" ON "ChangeSet"("at");

-- CreateIndex
CREATE INDEX "ChangeSet_area_at_idx" ON "ChangeSet"("area", "at");

-- CreateIndex
CREATE INDEX "ChangeItem_setId_idx" ON "ChangeItem"("setId");

-- CreateIndex
CREATE INDEX "ChangeItem_table_rowKey_idx" ON "ChangeItem"("table", "rowKey");

-- AddForeignKey
ALTER TABLE "TimetableEditor" ADD CONSTRAINT "TimetableEditor_timetableId_fkey" FOREIGN KEY ("timetableId") REFERENCES "Timetable"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimetableEditor" ADD CONSTRAINT "TimetableEditor_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChangeItem" ADD CONSTRAINT "ChangeItem_setId_fkey" FOREIGN KEY ("setId") REFERENCES "ChangeSet"("id") ON DELETE CASCADE ON UPDATE CASCADE;
