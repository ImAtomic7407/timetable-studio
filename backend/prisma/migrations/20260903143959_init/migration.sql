-- CreateEnum
CREATE TYPE "SubjectKind" AS ENUM ('THEORY', 'LAB', 'COMBINED');

-- CreateEnum
CREATE TYPE "RoomType" AS ENUM ('CLASSROOM', 'COMPUTER_LAB', 'SCIENCE_LAB', 'SEMINAR_HALL');

-- CreateEnum
CREATE TYPE "Designation" AS ENUM ('FACULTY', 'HOD', 'DEAN', 'VP');

-- CreateEnum
CREATE TYPE "EmploymentType" AS ENUM ('FULL_TIME', 'PART_TIME', 'GUEST');

-- CreateEnum
CREATE TYPE "SpecializationTier" AS ENUM ('PRIMARY', 'SECONDARY');

-- CreateEnum
CREATE TYPE "DayOfWeek" AS ENUM ('MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY');

-- CreateEnum
CREATE TYPE "ConstraintScope" AS ENUM ('GLOBAL', 'TEACHER', 'SUBJECT', 'SECTION', 'STREAM');

-- CreateEnum
CREATE TYPE "TimetableRunStatus" AS ENUM ('DRAFT', 'SOLVING', 'COMPLETE', 'FAILED', 'PUBLISHED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "SubjectComponent" AS ENUM ('THEORY', 'LAB');

-- CreateTable
CREATE TABLE "Stream" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "durationYears" INTEGER NOT NULL DEFAULT 3,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Stream_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Section" (
    "id" TEXT NOT NULL,
    "streamId" TEXT NOT NULL,
    "yearNumber" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "freePeriodsPerWeek" INTEGER NOT NULL DEFAULT 3,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Section_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Subject" (
    "id" TEXT NOT NULL,
    "streamId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "SubjectKind" NOT NULL,
    "theoryPeriodsPerWeek" INTEGER NOT NULL DEFAULT 0,
    "labPeriodsPerWeek" INTEGER NOT NULL DEFAULT 0,
    "semesterTotalPeriods" INTEGER,
    "requiredLabRoomType" "RoomType",
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Subject_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SectionSubjectOffering" (
    "id" TEXT NOT NULL,
    "sectionId" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "theoryPeriodsPerWeekOverride" INTEGER,
    "labPeriodsPerWeekOverride" INTEGER,
    "semesterTotalOverride" INTEGER,
    "pinnedTeacherId" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SectionSubjectOffering_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Room" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "RoomType" NOT NULL,
    "capacity" INTEGER,

    CONSTRAINT "Room_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SectionLabAssignment" (
    "id" TEXT NOT NULL,
    "sectionId" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "roomId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SectionLabAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Teacher" (
    "id" TEXT NOT NULL,
    "employeeCode" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "designation" "Designation" NOT NULL DEFAULT 'FACULTY',
    "employmentType" "EmploymentType" NOT NULL DEFAULT 'FULL_TIME',
    "maxPeriodsPerWeek" INTEGER NOT NULL DEFAULT 24,
    "maxClassesPerDay" INTEGER NOT NULL DEFAULT 5,
    "maxConsecutivePeriods" INTEGER NOT NULL DEFAULT 3,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Teacher_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TeacherStreamAssignment" (
    "id" TEXT NOT NULL,
    "teacherId" TEXT NOT NULL,
    "streamId" TEXT NOT NULL,
    "isPrimary" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "TeacherStreamAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TeacherSubjectSpecialization" (
    "id" TEXT NOT NULL,
    "teacherId" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "tier" "SpecializationTier" NOT NULL,

    CONSTRAINT "TeacherSubjectSpecialization_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TeacherAvailability" (
    "id" TEXT NOT NULL,
    "teacherId" TEXT NOT NULL,
    "dayOfWeek" "DayOfWeek" NOT NULL,
    "periodNumber" INTEGER,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TeacherAvailability_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PeriodSlot" (
    "id" TEXT NOT NULL,
    "dayOfWeek" "DayOfWeek" NOT NULL,
    "periodNumber" INTEGER NOT NULL,
    "startTime" TEXT NOT NULL,
    "endTime" TEXT NOT NULL,

    CONSTRAINT "PeriodSlot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConstraintRule" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "isHardByDefault" BOOLEAN NOT NULL,
    "defaultWeight" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConstraintRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConstraintConfig" (
    "id" TEXT NOT NULL,
    "ruleId" TEXT NOT NULL,
    "scope" "ConstraintScope" NOT NULL DEFAULT 'GLOBAL',
    "scopeId" TEXT,
    "isHard" BOOLEAN NOT NULL,
    "weight" INTEGER,
    "params" JSONB,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConstraintConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TimetableRun" (
    "id" TEXT NOT NULL,
    "label" TEXT,
    "status" "TimetableRunStatus" NOT NULL DEFAULT 'DRAFT',
    "objectiveScore" JSONB,
    "solverParamsSnapshot" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "TimetableRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScheduleSlot" (
    "id" TEXT NOT NULL,
    "timetableRunId" TEXT NOT NULL,
    "sectionId" TEXT NOT NULL,
    "offeringId" TEXT NOT NULL,
    "teacherId" TEXT NOT NULL,
    "roomId" TEXT,
    "dayOfWeek" "DayOfWeek" NOT NULL,
    "periodNumber" INTEGER NOT NULL,
    "component" "SubjectComponent",
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ScheduleSlot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Stream_code_key" ON "Stream"("code");

-- CreateIndex
CREATE UNIQUE INDEX "Section_streamId_yearNumber_label_key" ON "Section"("streamId", "yearNumber", "label");

-- CreateIndex
CREATE UNIQUE INDEX "Subject_streamId_year_code_key" ON "Subject"("streamId", "year", "code");

-- CreateIndex
CREATE UNIQUE INDEX "SectionSubjectOffering_sectionId_subjectId_key" ON "SectionSubjectOffering"("sectionId", "subjectId");

-- CreateIndex
CREATE UNIQUE INDEX "Room_name_key" ON "Room"("name");

-- CreateIndex
CREATE UNIQUE INDEX "SectionLabAssignment_sectionId_subjectId_key" ON "SectionLabAssignment"("sectionId", "subjectId");

-- CreateIndex
CREATE UNIQUE INDEX "Teacher_employeeCode_key" ON "Teacher"("employeeCode");

-- CreateIndex
CREATE UNIQUE INDEX "TeacherStreamAssignment_teacherId_streamId_key" ON "TeacherStreamAssignment"("teacherId", "streamId");

-- CreateIndex
CREATE UNIQUE INDEX "TeacherSubjectSpecialization_teacherId_subjectId_key" ON "TeacherSubjectSpecialization"("teacherId", "subjectId");

-- CreateIndex
CREATE UNIQUE INDEX "TeacherAvailability_teacherId_dayOfWeek_periodNumber_key" ON "TeacherAvailability"("teacherId", "dayOfWeek", "periodNumber");

-- CreateIndex
CREATE UNIQUE INDEX "PeriodSlot_dayOfWeek_periodNumber_key" ON "PeriodSlot"("dayOfWeek", "periodNumber");

-- CreateIndex
CREATE UNIQUE INDEX "ConstraintRule_key_key" ON "ConstraintRule"("key");

-- CreateIndex
CREATE INDEX "ConstraintConfig_ruleId_scope_scopeId_idx" ON "ConstraintConfig"("ruleId", "scope", "scopeId");

-- CreateIndex
CREATE UNIQUE INDEX "ScheduleSlot_timetableRunId_sectionId_dayOfWeek_periodNumbe_key" ON "ScheduleSlot"("timetableRunId", "sectionId", "dayOfWeek", "periodNumber");

-- CreateIndex
CREATE UNIQUE INDEX "ScheduleSlot_timetableRunId_teacherId_dayOfWeek_periodNumbe_key" ON "ScheduleSlot"("timetableRunId", "teacherId", "dayOfWeek", "periodNumber");

-- AddForeignKey
ALTER TABLE "Section" ADD CONSTRAINT "Section_streamId_fkey" FOREIGN KEY ("streamId") REFERENCES "Stream"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Subject" ADD CONSTRAINT "Subject_streamId_fkey" FOREIGN KEY ("streamId") REFERENCES "Stream"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SectionSubjectOffering" ADD CONSTRAINT "SectionSubjectOffering_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "Section"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SectionSubjectOffering" ADD CONSTRAINT "SectionSubjectOffering_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "Subject"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SectionSubjectOffering" ADD CONSTRAINT "SectionSubjectOffering_pinnedTeacherId_fkey" FOREIGN KEY ("pinnedTeacherId") REFERENCES "Teacher"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SectionLabAssignment" ADD CONSTRAINT "SectionLabAssignment_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "Section"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SectionLabAssignment" ADD CONSTRAINT "SectionLabAssignment_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "Subject"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SectionLabAssignment" ADD CONSTRAINT "SectionLabAssignment_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeacherStreamAssignment" ADD CONSTRAINT "TeacherStreamAssignment_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "Teacher"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeacherStreamAssignment" ADD CONSTRAINT "TeacherStreamAssignment_streamId_fkey" FOREIGN KEY ("streamId") REFERENCES "Stream"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeacherSubjectSpecialization" ADD CONSTRAINT "TeacherSubjectSpecialization_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "Teacher"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeacherSubjectSpecialization" ADD CONSTRAINT "TeacherSubjectSpecialization_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "Subject"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeacherAvailability" ADD CONSTRAINT "TeacherAvailability_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "Teacher"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConstraintConfig" ADD CONSTRAINT "ConstraintConfig_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "ConstraintRule"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScheduleSlot" ADD CONSTRAINT "ScheduleSlot_timetableRunId_fkey" FOREIGN KEY ("timetableRunId") REFERENCES "TimetableRun"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScheduleSlot" ADD CONSTRAINT "ScheduleSlot_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "Section"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScheduleSlot" ADD CONSTRAINT "ScheduleSlot_offeringId_fkey" FOREIGN KEY ("offeringId") REFERENCES "SectionSubjectOffering"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScheduleSlot" ADD CONSTRAINT "ScheduleSlot_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "Teacher"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScheduleSlot" ADD CONSTRAINT "ScheduleSlot_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE SET NULL ON UPDATE CASCADE;
