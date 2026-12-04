-- Student fields: details staff add to every student, and clubs.
-- The rules of each kind are checked only by @core studentFields.ts.

-- CreateEnum
CREATE TYPE "FieldKind" AS ENUM ('TEXT', 'NUMBER', 'DATE', 'CHOICE', 'YES_NO', 'PHONE', 'EMAIL', 'MEMBERSHIP');

-- CreateEnum
CREATE TYPE "MembershipState" AS ENUM ('REQUESTED', 'CONFIRMED', 'DECLINED', 'ENDED');

-- CreateTable
CREATE TABLE "StudentField" (
    "id" TEXT NOT NULL,
    "builtIn" TEXT,
    "label" TEXT NOT NULL,
    "kind" "FieldKind" NOT NULL,
    "rules" JSONB NOT NULL,
    "order" INTEGER NOT NULL,
    "showInList" BOOLEAN NOT NULL DEFAULT false,
    "inHeading" BOOLEAN NOT NULL DEFAULT false,
    "searchable" BOOLEAN NOT NULL DEFAULT false,
    "required" BOOLEAN NOT NULL DEFAULT false,
    "private" BOOLEAN NOT NULL DEFAULT false,
    "archivedAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StudentField_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StudentFieldOption" (
    "id" TEXT NOT NULL,
    "fieldId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "capacity" INTEGER,
    "archivedAt" TIMESTAMP(3),

    CONSTRAINT "StudentFieldOption_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StudentFieldValue" (
    "studentId" TEXT NOT NULL,
    "fieldId" TEXT NOT NULL,
    "text" TEXT,
    "num" DECIMAL(14,4),
    "date" DATE,
    "flag" BOOLEAN,
    "choices" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT,

    CONSTRAINT "StudentFieldValue_pkey" PRIMARY KEY ("studentId","fieldId")
);

-- CreateTable
CREATE TABLE "Membership" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "fieldId" TEXT NOT NULL,
    "optionId" TEXT NOT NULL,
    "state" "MembershipState" NOT NULL,
    "note" TEXT,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "requestedBy" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decidedBy" TEXT,
    "endedOn" DATE,

    CONSTRAINT "Membership_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "StudentField_builtIn_key" ON "StudentField"("builtIn");

-- CreateIndex
CREATE INDEX "StudentField_archivedAt_order_idx" ON "StudentField"("archivedAt", "order");

-- CreateIndex
CREATE INDEX "StudentFieldOption_fieldId_order_idx" ON "StudentFieldOption"("fieldId", "order");

-- CreateIndex
CREATE INDEX "StudentFieldValue_fieldId_num_idx" ON "StudentFieldValue"("fieldId", "num");

-- CreateIndex
CREATE INDEX "StudentFieldValue_fieldId_date_idx" ON "StudentFieldValue"("fieldId", "date");

-- CreateIndex
CREATE INDEX "StudentFieldValue_fieldId_text_idx" ON "StudentFieldValue"("fieldId", "text");

-- CreateIndex
CREATE INDEX "StudentFieldValue_choices_idx" ON "StudentFieldValue" USING GIN ("choices");

-- CreateIndex
CREATE INDEX "Membership_optionId_state_idx" ON "Membership"("optionId", "state");

-- CreateIndex
CREATE INDEX "Membership_studentId_state_idx" ON "Membership"("studentId", "state");

-- CreateIndex
CREATE INDEX "Membership_state_requestedAt_idx" ON "Membership"("state", "requestedAt");

-- AddForeignKey
ALTER TABLE "StudentFieldOption" ADD CONSTRAINT "StudentFieldOption_fieldId_fkey" FOREIGN KEY ("fieldId") REFERENCES "StudentField"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentFieldValue" ADD CONSTRAINT "StudentFieldValue_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudentFieldValue" ADD CONSTRAINT "StudentFieldValue_fieldId_fkey" FOREIGN KEY ("fieldId") REFERENCES "StudentField"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_fieldId_fkey" FOREIGN KEY ("fieldId") REFERENCES "StudentField"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_optionId_fkey" FOREIGN KEY ("optionId") REFERENCES "StudentFieldOption"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A label is used once (in any case) among fields still in use; an archived
-- field keeps its label without blocking a new one.
CREATE UNIQUE INDEX "StudentField_label_active_key" ON "StudentField" (lower("label")) WHERE "archivedAt" IS NULL;

-- The same for the answers on offer within one field.
CREATE UNIQUE INDEX "StudentFieldOption_fieldId_label_active_key" ON "StudentFieldOption" ("fieldId", lower("label")) WHERE "archivedAt" IS NULL;

-- One open request or membership per student and club. Declined and ended rows
-- stay as history, so asking again after a decline is a new row.
CREATE UNIQUE INDEX "Membership_studentId_optionId_open_key" ON "Membership" ("studentId", "optionId") WHERE "state" IN ('REQUESTED', 'CONFIRMED');

-- The six built-in contact details. Their values stay in the Student columns;
-- these rows only give them a place in settings (order, list column, must be
-- filled). Private: seen only with students.contacts.
INSERT INTO "StudentField" ("id", "builtIn", "label", "kind", "rules", "order", "private", "updatedAt")
VALUES
  (gen_random_uuid()::text, 'phone',       'Phone',           'PHONE', '{}', 1, true, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'email',       'Email',           'EMAIL', '{}', 2, true, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'fatherPhone', 'Father''s phone', 'PHONE', '{}', 3, true, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'motherPhone', 'Mother''s phone', 'PHONE', '{}', 4, true, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'bloodGroup',  'Blood group',     'TEXT',  '{"chars":"any","maxLength":3,"capitals":true,"lines":"one"}', 5, true, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'address',     'Address',         'TEXT',  '{"chars":"any","maxLength":400,"lines":"several"}', 6, true, CURRENT_TIMESTAMP)
ON CONFLICT ("builtIn") DO NOTHING;

-- Who may change the fields (dev) and confirm clubs (dev and registrar).
-- `npm start` does not run the seed, so the permissions and grants are here.
INSERT INTO "Permission" ("key", "description", "category", "createdAt")
VALUES
  ('students.settings', 'Add, change, order and archive student fields and clubs', 'Students', CURRENT_TIMESTAMP),
  ('students.memberships', 'Confirm, decline and end students'' club memberships', 'Students', CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionKey")
SELECT r."id", 'students.settings' FROM "Role" r WHERE r."key" = 'dev'
ON CONFLICT DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionKey")
SELECT r."id", 'students.memberships' FROM "Role" r WHERE r."key" IN ('dev', 'registrar')
ON CONFLICT DO NOTHING;
