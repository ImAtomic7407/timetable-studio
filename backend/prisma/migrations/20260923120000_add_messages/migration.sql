-- AlterTable
ALTER TABLE "CoverAssignment" ADD COLUMN     "answeredAt" TIMESTAMP(3),
ADD COLUMN     "declineAnswer" TEXT,
ADD COLUMN     "declineNote" TEXT,
ADD COLUMN     "declinedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "Message" (
    "id" TEXT NOT NULL,
    "threadUserId" TEXT NOT NULL,
    "authorUserId" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'text',
    "body" TEXT NOT NULL,
    "coverId" TEXT,
    "teacherReadAt" TIMESTAMP(3),
    "officeReadAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Message_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Message_threadUserId_createdAt_idx" ON "Message"("threadUserId", "createdAt");

-- AddForeignKey
ALTER TABLE "Message" ADD CONSTRAINT "Message_threadUserId_fkey" FOREIGN KEY ("threadUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Message" ADD CONSTRAINT "Message_authorUserId_fkey" FOREIGN KEY ("authorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
