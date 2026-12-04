-- Several files per post, each with a caption (homework and study material).
-- Design: docs/superpowers/specs/2026-11-25-drive-upload-design.md.
-- Each piece of material's one file becomes a StoredFile (id 'mf_' || material id)
-- on that material at position 0. Files on disk are not moved or renamed:
-- storedName keeps pointing at the same bytes. sha256 '' = made before sums were kept.
-- Checked by test/storedFilesMigration.test.ts.

-- CreateTable
CREATE TABLE "StoredFile" (
    "id" TEXT NOT NULL,
    "ownerUserId" TEXT,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "storedName" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "previewName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attachedAt" TIMESTAMP(3),
    "removedAt" TIMESTAMP(3),

    CONSTRAINT "StoredFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MaterialFile" (
    "materialId" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,
    "caption" TEXT NOT NULL DEFAULT '',
    "position" INTEGER NOT NULL,

    CONSTRAINT "MaterialFile_pkey" PRIMARY KEY ("materialId","fileId")
);

-- CreateTable
CREATE TABLE "HomeworkFile" (
    "homeworkId" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,
    "caption" TEXT NOT NULL DEFAULT '',
    "position" INTEGER NOT NULL,

    CONSTRAINT "HomeworkFile_pkey" PRIMARY KEY ("homeworkId","fileId")
);

-- CreateIndex
CREATE UNIQUE INDEX "StoredFile_storedName_key" ON "StoredFile"("storedName");

-- CreateIndex
CREATE INDEX "StoredFile_ownerUserId_createdAt_idx" ON "StoredFile"("ownerUserId", "createdAt");

-- CreateIndex
CREATE INDEX "StoredFile_attachedAt_idx" ON "StoredFile"("attachedAt");

-- CreateIndex
CREATE INDEX "StoredFile_removedAt_idx" ON "StoredFile"("removedAt");

-- CreateIndex
CREATE INDEX "MaterialFile_fileId_idx" ON "MaterialFile"("fileId");

-- CreateIndex
CREATE INDEX "HomeworkFile_fileId_idx" ON "HomeworkFile"("fileId");

-- AddForeignKey
ALTER TABLE "StoredFile" ADD CONSTRAINT "StoredFile_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaterialFile" ADD CONSTRAINT "MaterialFile_materialId_fkey" FOREIGN KEY ("materialId") REFERENCES "Material"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaterialFile" ADD CONSTRAINT "MaterialFile_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "StoredFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HomeworkFile" ADD CONSTRAINT "HomeworkFile_homeworkId_fkey" FOREIGN KEY ("homeworkId") REFERENCES "Homework"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HomeworkFile" ADD CONSTRAINT "HomeworkFile_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "StoredFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Copy each material's file across.
INSERT INTO "StoredFile" ("id", "ownerUserId", "fileName", "mimeType", "kind", "sizeBytes", "storedName", "sha256", "createdAt", "attachedAt")
SELECT 'mf_' || "id", "ownerUserId", "fileName", "mimeType",
       COALESCE(lower(substring("fileName" from '\.([^.]+)$')), ''),
       "sizeBytes", "storedName", '', "createdAt", "createdAt"
FROM "Material";

INSERT INTO "MaterialFile" ("materialId", "fileId", "caption", "position")
SELECT "id", 'mf_' || "id", '', 0
FROM "Material";

-- AlterTable
ALTER TABLE "Material" DROP COLUMN "fileName",
DROP COLUMN "mimeType",
DROP COLUMN "sizeBytes",
DROP COLUMN "storedName",
DROP COLUMN "version";
