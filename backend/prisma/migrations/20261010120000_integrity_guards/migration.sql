-- Integrity guards, second round: rules the services already keep, now also kept by the
-- database. Partial indexes, EXCLUDE and CHECK constraints are not in schema.prisma, so
-- test/dbGuards.test.ts fails if any goes missing. If existing rows break a rule, this
-- migration stops with an error instead of changing data.

-- ---- A membership's option is one of its own field's options ---------------------------

CREATE UNIQUE INDEX "StudentFieldOption_id_fieldId_key" ON "StudentFieldOption"("id", "fieldId");
ALTER TABLE "Membership" DROP CONSTRAINT "Membership_optionId_fkey";
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_optionId_fieldId_fkey"
  FOREIGN KEY ("optionId", "fieldId") REFERENCES "StudentFieldOption"("id", "fieldId")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---- Class history: one open placement, no overlapping days ---------------------------

-- Days are half-open: a move closes the old class on the day the new one starts.
ALTER TABLE "StudentPlacement" ADD CONSTRAINT "StudentPlacement_days_check"
  CHECK ("toDay" IS NULL OR "toDay" >= "fromDay");
CREATE UNIQUE INDEX "StudentPlacement_open_key" ON "StudentPlacement" ("studentId") WHERE "toDay" IS NULL;
CREATE EXTENSION IF NOT EXISTS btree_gist;
ALTER TABLE "StudentPlacement" ADD CONSTRAINT "StudentPlacement_no_overlap"
  EXCLUDE USING gist ("studentId" WITH =, daterange("fromDay", "toDay", '[)') WITH &&);

-- The open placement names the student's current class. Checked at commit, so a move
-- (student row and placements changed in one transaction) passes; a half-done one fails.
CREATE FUNCTION "student_class_matches"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  sid text;
BEGIN
  IF TG_TABLE_NAME = 'Student' THEN
    sid := NEW."id";
  ELSE
    sid := NEW."studentId";
  END IF;
  IF EXISTS (
    SELECT 1 FROM "StudentPlacement" p JOIN "Student" s ON s."id" = p."studentId"
    WHERE p."studentId" = sid AND p."toDay" IS NULL AND p."sectionId" <> s."sectionId"
  ) THEN
    RAISE EXCEPTION 'StudentPlacement_matches_student: the open placement of student % is not their class', sid
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER "Student_class_matches" AFTER INSERT OR UPDATE OF "sectionId" ON "Student"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "student_class_matches"();
CREATE CONSTRAINT TRIGGER "StudentPlacement_class_matches" AFTER INSERT OR UPDATE ON "StudentPlacement"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "student_class_matches"();

-- ---- Faces ------------------------------------------------------------------------------

-- Kiosks are cancelled, never deleted, so a sighting can always name its kiosk.
ALTER TABLE "FaceSighting" ADD CONSTRAINT "FaceSighting_deviceId_fkey"
  FOREIGN KEY ("deviceId") REFERENCES "FaceDevice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- "Every sighting of this teacher" for an inquiry.
CREATE INDEX "FaceSighting_subjectId_at_idx" ON "FaceSighting"("subjectId", "at");

-- One live sign-in key per person and key. Not unique across people: the front-office
-- computer signs for everyone scanned there with one shared key.
CREATE UNIQUE INDEX "FaceLoginDevice_live_key" ON "FaceLoginDevice" ("userId", "publicKey") WHERE "revokedAt" IS NULL;

-- The same ranges patchSettings (services/face.ts) checks.
ALTER TABLE "FaceSettings" ADD CONSTRAINT "FaceSettings_ranges_check" CHECK (
  "similarity" BETWEEN 0.1 AND 0.99
  AND "loginSimilarity" BETWEEN 0.3 AND 0.95
  AND "margin" BETWEEN 0 AND 0.5
  AND "framesWindow" BETWEEN 1 AND 30
  AND "framesNeeded" BETWEEN 1 AND "framesWindow"
  AND "libraryDays" BETWEEN 1 AND 60
  AND "deskMarking" IN ('card', 'face', 'card_or_face')
);
