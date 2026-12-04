-- The first schema's solver tables were never used: timetables are saved as
-- whole drafts in "Timetable", and which teacher takes which class is set per
-- class in the editor. Owner, 2026-10-23: "yes delete the 4 unused tables".
DROP TABLE "ScheduleSlot";
DROP TABLE "TimetableRun";
DROP TABLE "SectionLabAssignment";
DROP TABLE "SectionSubjectOffering";
DROP TYPE "TimetableRunStatus";
DROP TYPE "SubjectComponent";
