-- The face notice now also covers marking teachers in at the attendance desk.
ALTER TABLE "FaceSettings" ALTER COLUMN "noticeVersion" SET DEFAULT 'v2';
UPDATE "FaceSettings" SET "noticeVersion" = 'v2' WHERE "noticeVersion" = 'v1';
