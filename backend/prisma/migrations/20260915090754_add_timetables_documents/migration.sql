-- CreateEnum
CREATE TYPE "TimetableStage" AS ENUM ('DRAFT', 'FINALIZED', 'PUBLISHED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "GenerationStatus" AS ENUM ('RUNNING', 'SUCCEEDED', 'FAILED');

-- CreateTable
CREATE TABLE "Timetable" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "stage" "TimetableStage" NOT NULL DEFAULT 'DRAFT',
    "cells" JSONB NOT NULL,
    "config" JSONB NOT NULL,
    "basedOnId" TEXT,
    "basedOnName" TEXT,
    "configFromId" TEXT,
    "configFromName" TEXT,
    "lastGeneration" JSONB,
    "createdByUserId" TEXT,
    "createdByName" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Timetable_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GenerationRun" (
    "id" TEXT NOT NULL,
    "timetableId" TEXT NOT NULL,
    "status" "GenerationStatus" NOT NULL DEFAULT 'RUNNING',
    "input" JSONB NOT NULL,
    "output" JSONB,
    "error" TEXT,
    "startedById" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "GenerationRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Timetable_stage_idx" ON "Timetable"("stage");

-- CreateIndex
CREATE INDEX "GenerationRun_timetableId_startedAt_idx" ON "GenerationRun"("timetableId", "startedAt");

-- AddForeignKey
ALTER TABLE "GenerationRun" ADD CONSTRAINT "GenerationRun_timetableId_fkey" FOREIGN KEY ("timetableId") REFERENCES "Timetable"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Partial unique index for single published timetable
CREATE UNIQUE INDEX "Timetable_single_published_idx" ON "Timetable" ("stage") WHERE "stage" = 'PUBLISHED';

