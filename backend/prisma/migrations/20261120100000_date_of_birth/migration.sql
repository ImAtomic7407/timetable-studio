-- Date of birth: a student detail asked of everyone (a day, no time), and a
-- choice on information requests between "must answer" and a normal ask.
ALTER TABLE "Student" ADD COLUMN "dateOfBirth" DATE;
ALTER TABLE "FieldRequest" ADD COLUMN "mandatory" BOOLEAN NOT NULL DEFAULT false;

-- The built-in field that gives it a place in settings. Required and private
-- from the start: seen only with students.contacts. The standing must-answer
-- request is made by the server at start-up (ensureBirthDateRequest).
INSERT INTO "StudentField" ("id", "builtIn", "label", "kind", "rules", "order", "required", "private", "updatedAt")
VALUES (gen_random_uuid()::text, 'dateOfBirth', 'Date of birth', 'DATE', '{"style":"DD/MM/YYYY","notFuture":true,"notBefore":"1940-01-01"}', 8, true, true, CURRENT_TIMESTAMP)
ON CONFLICT ("builtIn") DO NOTHING;
