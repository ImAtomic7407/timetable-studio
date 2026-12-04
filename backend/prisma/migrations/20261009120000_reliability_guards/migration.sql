-- Reliability guards (design: docs/design-db-reliability.md).
-- Prisma's schema language cannot describe partial indexes or CHECK constraints, so they
-- live only here, like "Timetable_single_published_idx". test/dbGuards.test.ts fails if
-- any of them goes missing. If existing rows break a rule, this migration stops with an
-- error instead of changing data.

-- ---- One live row where only one may be live ---------------------------------------

-- A class has at most one live cover in a period, and a teacher covers at most one class
-- in a period. Released covers stay as history. Teacher first: it also serves
-- "Classes you are covering" (cover teacher + dates).
CREATE UNIQUE INDEX "CoverAssignment_live_class_key"
  ON "CoverAssignment" ("date", "period", "sectionId") WHERE "releasedAt" IS NULL;
CREATE UNIQUE INDEX "CoverAssignment_live_teacher_key"
  ON "CoverAssignment" ("coverKey", "date", "period") WHERE "releasedAt" IS NULL;

-- One working QR card per person; cancelled cards stay for the "cancelled on" message.
CREATE UNIQUE INDEX "QrCredential_live_user_key"
  ON "QrCredential" ("userId") WHERE "revokedAt" IS NULL;

-- One college-wide setting per rule, and one per rule and person/class/subject/stream.
CREATE UNIQUE INDEX "ConstraintConfig_global_key"
  ON "ConstraintConfig" ("ruleId") WHERE "scope" = 'GLOBAL' AND "scopeId" IS NULL;
CREATE UNIQUE INDEX "ConstraintConfig_scoped_key"
  ON "ConstraintConfig" ("ruleId", "scope", "scopeId") WHERE "scopeId" IS NOT NULL;

-- A teacher has at most one whole-day block per weekday (NULL period = whole day; the
-- ordinary unique index lets NULLs repeat).
CREATE UNIQUE INDEX "TeacherAvailability_whole_day_key"
  ON "TeacherAvailability" ("teacherId", "dayOfWeek") WHERE "periodNumber" IS NULL;

-- ---- Values that can never be right --------------------------------------------------

ALTER TABLE "Stream" ADD CONSTRAINT "Stream_durationYears_check" CHECK ("durationYears" > 0);
ALTER TABLE "Section" ADD CONSTRAINT "Section_yearNumber_check" CHECK ("yearNumber" >= 1);
ALTER TABLE "Section" ADD CONSTRAINT "Section_freePeriodsPerWeek_check" CHECK ("freePeriodsPerWeek" >= 0);
ALTER TABLE "Room" ADD CONSTRAINT "Room_capacity_check" CHECK ("capacity" IS NULL OR "capacity" > 0);
ALTER TABLE "Teacher" ADD CONSTRAINT "Teacher_limits_check"
  CHECK ("maxPeriodsPerWeek" > 0 AND "maxClassesPerDay" > 0 AND "maxConsecutivePeriods" > 0);
ALTER TABLE "TeacherAvailability" ADD CONSTRAINT "TeacherAvailability_period_check"
  CHECK ("periodNumber" IS NULL OR "periodNumber" >= 1);
ALTER TABLE "PeriodSlot" ADD CONSTRAINT "PeriodSlot_times_check"
  CHECK ("periodNumber" >= 1
     AND "startTime" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
     AND "endTime" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
     AND "startTime" < "endTime");

-- Dates are kept as 'YYYY-MM-DD' text (sorts and compares correctly); make sure they are.
ALTER TABLE "AttendanceDay" ADD CONSTRAINT "AttendanceDay_date_check"
  CHECK ("date" ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$');
ALTER TABLE "AttendanceMark" ADD CONSTRAINT "AttendanceMark_date_check"
  CHECK ("date" ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$' AND "minutesLate" >= 0);
ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_dates_check"
  CHECK ("fromDate" ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'
     AND "toDate" ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'
     AND "toDate" >= "fromDate");
ALTER TABLE "CoverAssignment" ADD CONSTRAINT "CoverAssignment_date_check"
  CHECK ("date" ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$' AND "period" >= 1);

-- ---- Indexes for counts every screen asks for -----------------------------------------

-- The bell: unread notices of one person.
CREATE INDEX "Notification_unread_idx" ON "Notification" ("userId") WHERE "readAt" IS NULL;
-- Unread chat lines, teacher side and office side.
CREATE INDEX "Message_teacher_unread_idx" ON "Message" ("threadUserId") WHERE "teacherReadAt" IS NULL;
CREATE INDEX "Message_office_unread_idx" ON "Message" ("threadUserId") WHERE "officeReadAt" IS NULL;
