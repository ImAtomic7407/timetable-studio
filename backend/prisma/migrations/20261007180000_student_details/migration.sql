-- Contact and personal details on the student (all optional).
ALTER TABLE "Student"
  ADD COLUMN "phone" TEXT,
  ADD COLUMN "email" TEXT,
  ADD COLUMN "fatherPhone" TEXT,
  ADD COLUMN "motherPhone" TEXT,
  ADD COLUMN "bloodGroup" TEXT,
  ADD COLUMN "address" TEXT;

-- Who may see them. `npm start` does not run the seed, so the permission and
-- its grants are put here.
INSERT INTO "Permission" ("key", "description", "category", "createdAt")
VALUES ('students.contacts', 'See and search students'' phone numbers, email, parents'' numbers, blood group and address', 'Students', CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionKey")
SELECT r."id", 'students.contacts' FROM "Role" r WHERE r."key" IN ('dev', 'registrar')
ON CONFLICT DO NOTHING;
