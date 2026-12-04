-- Every timetable is changed only by the developer and the people on its list
-- (docs/design-registrar-and-history.md §3). The person who made a draft goes
-- on its list when their account still exists; the developer can open it to
-- everyone or list others from the timetable's access panel.
ALTER TABLE "Timetable" ALTER COLUMN "editAccess" SET DEFAULT 'LISTED';

UPDATE "Timetable" SET "editAccess" = 'LISTED' WHERE "editAccess" = 'OPEN';

INSERT INTO "TimetableEditor" ("timetableId", "userId", "addedAt", "addedById")
SELECT t."id", t."createdByUserId", CURRENT_TIMESTAMP, NULL
FROM "Timetable" t
JOIN "User" u ON u."id" = t."createdByUserId" AND u."kind" <> 'STUDENT'
ON CONFLICT DO NOTHING;
