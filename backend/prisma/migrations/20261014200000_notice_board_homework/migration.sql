-- CreateEnum
CREATE TYPE "NoticeTarget" AS ENUM ('STREAM', 'CLASS');

-- CreateTable
CREATE TABLE "Announcement" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "until" TEXT,
    "everyone" BOOLEAN NOT NULL DEFAULT false,
    "byTeacher" BOOLEAN NOT NULL DEFAULT false,
    "authorUserId" TEXT,
    "authorName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Announcement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnnouncementAudience" (
    "announcementId" TEXT NOT NULL,
    "kind" "NoticeTarget" NOT NULL,
    "targetId" TEXT NOT NULL,

    CONSTRAINT "AnnouncementAudience_pkey" PRIMARY KEY ("announcementId","targetId")
);

-- CreateTable
CREATE TABLE "Homework" (
    "id" TEXT NOT NULL,
    "sectionId" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "subjectName" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "details" TEXT NOT NULL DEFAULT '',
    "dueDate" TEXT NOT NULL,
    "teacherUserId" TEXT,
    "teacherName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Homework_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Announcement_everyone_createdAt_idx" ON "Announcement"("everyone", "createdAt");

-- CreateIndex
CREATE INDEX "Announcement_authorUserId_createdAt_idx" ON "Announcement"("authorUserId", "createdAt");

-- CreateIndex
CREATE INDEX "AnnouncementAudience_targetId_idx" ON "AnnouncementAudience"("targetId");

-- CreateIndex
CREATE INDEX "Homework_sectionId_dueDate_idx" ON "Homework"("sectionId", "dueDate");

-- CreateIndex
CREATE INDEX "Homework_teacherUserId_dueDate_idx" ON "Homework"("teacherUserId", "dueDate");

-- AddForeignKey
ALTER TABLE "AnnouncementAudience" ADD CONSTRAINT "AnnouncementAudience_announcementId_fkey" FOREIGN KEY ("announcementId") REFERENCES "Announcement"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Homework" ADD CONSTRAINT "Homework_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "Section"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

