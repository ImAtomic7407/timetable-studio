-- CreateEnum
CREATE TYPE "FaceSubject" AS ENUM ('TEACHER', 'STUDENT');

-- AlterEnum
ALTER TYPE "AttendanceMethod" ADD VALUE 'FACE';

-- AlterTable
ALTER TABLE "AttendanceMark" ADD COLUMN     "deviceId" TEXT,
ADD COLUMN     "faceScore" DOUBLE PRECISION,
ADD COLUMN     "timeFromKiosk" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "FaceEnrolment" (
    "id" TEXT NOT NULL,
    "subjectType" "FaceSubject" NOT NULL,
    "subjectId" TEXT NOT NULL,
    "modelVersion" TEXT NOT NULL,
    "templates" BYTEA NOT NULL,
    "templateCount" INTEGER NOT NULL,
    "quality" DOUBLE PRECISION NOT NULL,
    "lookAlikeOf" TEXT,
    "seq" INTEGER NOT NULL,
    "enrolledById" TEXT NOT NULL,
    "deviceId" TEXT,
    "revokedAt" TIMESTAMP(3),
    "revokedWhy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FaceEnrolment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FaceCounter" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "n" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "FaceCounter_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FaceConsent" (
    "id" TEXT NOT NULL,
    "subjectType" "FaceSubject" NOT NULL,
    "subjectId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "noticeVersion" TEXT NOT NULL,
    "recordedById" TEXT NOT NULL,
    "deviceId" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FaceConsent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FaceDevice" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "lastSyncAt" TIMESTAMP(3),
    "lastSeenAt" TIMESTAMP(3),
    "modelVersion" TEXT,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FaceDevice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FaceSighting" (
    "id" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "score" DOUBLE PRECISION NOT NULL,
    "margin" DOUBLE PRECISION NOT NULL,
    "liveness" DOUBLE PRECISION,
    "clockFromKiosk" BOOLEAN NOT NULL DEFAULT false,
    "result" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FaceSighting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FaceSettings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "similarity" DOUBLE PRECISION NOT NULL DEFAULT 0.45,
    "margin" DOUBLE PRECISION NOT NULL DEFAULT 0.08,
    "framesNeeded" INTEGER NOT NULL DEFAULT 3,
    "framesWindow" INTEGER NOT NULL DEFAULT 5,
    "livenessRequired" BOOLEAN NOT NULL DEFAULT false,
    "libraryDays" INTEGER NOT NULL DEFAULT 7,
    "modelVersion" TEXT NOT NULL DEFAULT '',
    "noticeVersion" TEXT NOT NULL DEFAULT 'v1',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FaceSettings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FaceEnrolment_seq_idx" ON "FaceEnrolment"("seq");

-- CreateIndex
CREATE UNIQUE INDEX "FaceEnrolment_subjectType_subjectId_modelVersion_key" ON "FaceEnrolment"("subjectType", "subjectId", "modelVersion");

-- CreateIndex
CREATE INDEX "FaceConsent_subjectType_subjectId_idx" ON "FaceConsent"("subjectType", "subjectId");

-- CreateIndex
CREATE UNIQUE INDEX "FaceDevice_tokenHash_key" ON "FaceDevice"("tokenHash");

-- CreateIndex
CREATE INDEX "FaceSighting_deviceId_receivedAt_idx" ON "FaceSighting"("deviceId", "receivedAt");

