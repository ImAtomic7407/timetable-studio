-- Date of birth is part of every student's details, so it is a column of the
-- student list from the start (the office can still take it off in Student
-- settings). Skipped when the list already has its 6 columns.
UPDATE "StudentField"
SET "showInList" = true, "version" = "version" + 1, "updatedAt" = CURRENT_TIMESTAMP
WHERE "builtIn" = 'dateOfBirth'
  AND "showInList" = false
  AND "archivedAt" IS NULL
  AND (SELECT count(*) FROM "StudentField" WHERE "showInList" = true AND "archivedAt" IS NULL) < 6;
