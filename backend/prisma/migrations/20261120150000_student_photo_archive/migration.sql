-- Photos are never thrown away: the old one is copied here before a replace or remove.
CREATE TABLE "StudentPhotoArchive" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "bytes" BYTEA NOT NULL,
    "mime" TEXT NOT NULL,
    "takenAt" TIMESTAMP(3) NOT NULL,
    "archivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archivedById" TEXT,
    "reason" TEXT NOT NULL,

    CONSTRAINT "StudentPhotoArchive_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "StudentPhotoArchive_studentId_archivedAt_idx" ON "StudentPhotoArchive"("studentId", "archivedAt");
