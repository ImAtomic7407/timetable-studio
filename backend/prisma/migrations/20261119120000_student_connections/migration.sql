-- CreateTable
CREATE TABLE "DoubtThread" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "teacherId" TEXT NOT NULL,
    "sectionId" TEXT NOT NULL,
    "lastAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastFrom" TEXT NOT NULL,
    "studentReadAt" TIMESTAMP(3),
    "teacherReadAt" TIMESTAMP(3),
    "answeredAt" TIMESTAMP(3),
    "pausedUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DoubtThread_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DoubtMessage" (
    "id" TEXT NOT NULL,
    "threadId" TEXT NOT NULL,
    "fromStudent" BOOLEAN NOT NULL,
    "authorUserId" TEXT,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DoubtMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FieldRequest" (
    "id" TEXT NOT NULL,
    "fieldId" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "until" TEXT,
    "everyone" BOOLEAN NOT NULL DEFAULT false,
    "createdByUserId" TEXT,
    "createdByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),

    CONSTRAINT "FieldRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FieldRequestAudience" (
    "requestId" TEXT NOT NULL,
    "kind" "NoticeTarget" NOT NULL,
    "targetId" TEXT NOT NULL,

    CONSTRAINT "FieldRequestAudience_pkey" PRIMARY KEY ("requestId","targetId")
);

-- CreateIndex
CREATE INDEX "DoubtThread_teacherId_lastAt_idx" ON "DoubtThread"("teacherId", "lastAt");

-- CreateIndex
CREATE UNIQUE INDEX "DoubtThread_studentId_teacherId_key" ON "DoubtThread"("studentId", "teacherId");

-- CreateIndex
CREATE INDEX "DoubtMessage_threadId_createdAt_idx" ON "DoubtMessage"("threadId", "createdAt");

-- CreateIndex
CREATE INDEX "FieldRequest_closedAt_createdAt_idx" ON "FieldRequest"("closedAt", "createdAt");

-- AddForeignKey
ALTER TABLE "DoubtThread" ADD CONSTRAINT "DoubtThread_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DoubtThread" ADD CONSTRAINT "DoubtThread_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "Teacher"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DoubtMessage" ADD CONSTRAINT "DoubtMessage_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "DoubtThread"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FieldRequest" ADD CONSTRAINT "FieldRequest_fieldId_fkey" FOREIGN KEY ("fieldId") REFERENCES "StudentField"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FieldRequestAudience" ADD CONSTRAINT "FieldRequestAudience_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "FieldRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

