-- Teacher is the master list. Everything about a teacher now points at a Teacher
-- row by id: attendance, leave, cover and faces. Timetables name teachers by their
-- own ids ("mr-rohan"); TeacherKey records which row each id means. Existing rows are
-- linked by the rule the code used until now (the id, or the id without its title,
-- upper-cased, as the employee code). A row that cannot be linked stops the
-- migration instead of being guessed.

-- ---- Teacher status and merges ---------------------------------------------------

CREATE TYPE "TeacherStatus" AS ENUM ('CURRENT', 'LEFT');
ALTER TABLE "Teacher"
  ADD COLUMN "status" "TeacherStatus" NOT NULL DEFAULT 'CURRENT',
  ADD COLUMN "leftOn" DATE,
  ADD COLUMN "leftReason" TEXT,
  ADD COLUMN "mergedIntoId" TEXT;
ALTER TABLE "Teacher" ADD CONSTRAINT "Teacher_mergedIntoId_fkey"
  FOREIGN KEY ("mergedIntoId") REFERENCES "Teacher"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "Teacher_status_name_idx" ON "Teacher"("status", "name");
-- Left means a day it happened; a merged row has left, into someone else.
ALTER TABLE "Teacher" ADD CONSTRAINT "Teacher_left_check" CHECK (
  ("status" = 'LEFT') = ("leftOn" IS NOT NULL)
  AND ("mergedIntoId" IS NULL OR ("status" = 'LEFT' AND "mergedIntoId" <> "id"))
);

-- ---- Timetable ids -------------------------------------------------------------------

CREATE TABLE "TeacherKey" (
  "key" TEXT NOT NULL,
  "teacherId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TeacherKey_pkey" PRIMARY KEY ("key")
);
CREATE INDEX "TeacherKey_teacherId_idx" ON "TeacherKey"("teacherId");
ALTER TABLE "TeacherKey" ADD CONSTRAINT "TeacherKey_teacherId_fkey"
  FOREIGN KEY ("teacherId") REFERENCES "Teacher"("id") ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "TeacherKey" ("key", "teacherId")
SELECT DISTINCT ON (k."key") k."key", t."id"
FROM (
  SELECT e->>'id' AS "key"
    FROM "Timetable",
         jsonb_array_elements(CASE WHEN jsonb_typeof("config"->'teachers') = 'array' THEN "config"->'teachers' ELSE '[]'::jsonb END) e
  UNION SELECT "teacherKey" FROM "AttendanceMark"
  UNION SELECT "teacherKey" FROM "LeaveRequest"
  UNION SELECT "absentKey" FROM "CoverAssignment"
  UNION SELECT "coverKey" FROM "CoverAssignment"
) k
JOIN "Teacher" t
  ON t."employeeCode" IN (k."key", upper(regexp_replace(k."key", '^(dr|mr|mrs|ms|fr|sr|prof)-', '')))
WHERE k."key" IS NOT NULL AND k."key" <> ''
ORDER BY k."key", (t."employeeCode" = k."key") DESC;

-- ---- Attendance, leave, cover --------------------------------------------------------

ALTER TABLE "AttendanceMark" ADD COLUMN "teacherId" TEXT;
UPDATE "AttendanceMark" m SET "teacherId" = k."teacherId" FROM "TeacherKey" k WHERE k."key" = m."teacherKey";
ALTER TABLE "AttendanceMark" ALTER COLUMN "teacherId" SET NOT NULL;
ALTER TABLE "AttendanceMark" ADD CONSTRAINT "AttendanceMark_teacherId_fkey"
  FOREIGN KEY ("teacherId") REFERENCES "Teacher"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE UNIQUE INDEX "AttendanceMark_date_teacherId_key" ON "AttendanceMark"("date", "teacherId");
CREATE INDEX "AttendanceMark_teacherId_date_idx" ON "AttendanceMark"("teacherId", "date");

ALTER TABLE "LeaveRequest" ADD COLUMN "teacherId" TEXT;
UPDATE "LeaveRequest" r SET "teacherId" = k."teacherId" FROM "TeacherKey" k WHERE k."key" = r."teacherKey";
ALTER TABLE "LeaveRequest" ALTER COLUMN "teacherId" SET NOT NULL;
ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_teacherId_fkey"
  FOREIGN KEY ("teacherId") REFERENCES "Teacher"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "LeaveRequest_teacherId_fromDate_idx" ON "LeaveRequest"("teacherId", "fromDate");

ALTER TABLE "CoverAssignment" ADD COLUMN "absentTeacherId" TEXT, ADD COLUMN "coverTeacherId" TEXT;
UPDATE "CoverAssignment" c SET "absentTeacherId" = k."teacherId" FROM "TeacherKey" k WHERE k."key" = c."absentKey";
UPDATE "CoverAssignment" c SET "coverTeacherId" = k."teacherId" FROM "TeacherKey" k WHERE k."key" = c."coverKey";
ALTER TABLE "CoverAssignment" ALTER COLUMN "absentTeacherId" SET NOT NULL, ALTER COLUMN "coverTeacherId" SET NOT NULL;
ALTER TABLE "CoverAssignment" ADD CONSTRAINT "CoverAssignment_absentTeacherId_fkey"
  FOREIGN KEY ("absentTeacherId") REFERENCES "Teacher"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CoverAssignment" ADD CONSTRAINT "CoverAssignment_coverTeacherId_fkey"
  FOREIGN KEY ("coverTeacherId") REFERENCES "Teacher"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "CoverAssignment_absentTeacherId_date_idx" ON "CoverAssignment"("absentTeacherId", "date");
CREATE INDEX "CoverAssignment_coverTeacherId_date_idx" ON "CoverAssignment"("coverTeacherId", "date");

-- ---- Faces -----------------------------------------------------------------------------

-- A teacher's enrolment and consent carry the Teacher id twice: `subjectId` (sealed into
-- the templates, so it can never change) and `teacherId` (the link). Rows of a teacher
-- removed before this migration stay unlinked; a live enrolment is always linked.
ALTER TABLE "FaceEnrolment" ADD COLUMN "teacherId" TEXT;
UPDATE "FaceEnrolment" f SET "teacherId" = f."subjectId"
  WHERE f."subjectType" = 'TEACHER' AND EXISTS (SELECT 1 FROM "Teacher" t WHERE t."id" = f."subjectId");
ALTER TABLE "FaceEnrolment" ADD CONSTRAINT "FaceEnrolment_teacherId_fkey"
  FOREIGN KEY ("teacherId") REFERENCES "Teacher"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "FaceEnrolment_teacherId_idx" ON "FaceEnrolment"("teacherId");
ALTER TABLE "FaceEnrolment" ADD CONSTRAINT "FaceEnrolment_teacher_check" CHECK (
  ("teacherId" IS NULL OR ("subjectType" = 'TEACHER' AND "teacherId" = "subjectId"))
  AND ("subjectType" <> 'TEACHER' OR "revokedAt" IS NOT NULL OR "teacherId" IS NOT NULL)
);

ALTER TABLE "FaceConsent" ADD COLUMN "teacherId" TEXT;
UPDATE "FaceConsent" f SET "teacherId" = f."subjectId"
  WHERE f."subjectType" = 'TEACHER' AND EXISTS (SELECT 1 FROM "Teacher" t WHERE t."id" = f."subjectId");
ALTER TABLE "FaceConsent" ADD CONSTRAINT "FaceConsent_teacherId_fkey"
  FOREIGN KEY ("teacherId") REFERENCES "Teacher"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "FaceConsent_teacherId_idx" ON "FaceConsent"("teacherId");
ALTER TABLE "FaceConsent" ADD CONSTRAINT "FaceConsent_teacher_check" CHECK (
  "teacherId" IS NULL OR ("subjectType" = 'TEACHER' AND "teacherId" = "subjectId")
);

ALTER TABLE "FaceSighting" ADD COLUMN "teacherId" TEXT;
UPDATE "FaceSighting" f SET "teacherId" = f."subjectId"
  WHERE EXISTS (SELECT 1 FROM "Teacher" t WHERE t."id" = f."subjectId");
ALTER TABLE "FaceSighting" ADD CONSTRAINT "FaceSighting_teacherId_fkey"
  FOREIGN KEY ("teacherId") REFERENCES "Teacher"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "FaceSighting_teacherId_at_idx" ON "FaceSighting"("teacherId", "at");
ALTER TABLE "FaceSighting" ADD CONSTRAINT "FaceSighting_teacher_check" CHECK (
  "teacherId" IS NULL OR "teacherId" = "subjectId"
);
