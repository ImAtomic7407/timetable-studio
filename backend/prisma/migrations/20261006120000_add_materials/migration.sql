-- CreateTable
CREATE TABLE "Material" (
    "id" TEXT NOT NULL,
    "ownerUserId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "storedName" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Material_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MaterialAudience" (
    "materialId" TEXT NOT NULL,
    "sectionId" TEXT NOT NULL,

    CONSTRAINT "MaterialAudience_pkey" PRIMARY KEY ("materialId","sectionId")
);

-- CreateIndex
CREATE INDEX "Material_ownerUserId_updatedAt_idx" ON "Material"("ownerUserId", "updatedAt");

-- CreateIndex
CREATE INDEX "MaterialAudience_sectionId_idx" ON "MaterialAudience"("sectionId");

-- AddForeignKey
ALTER TABLE "Material" ADD CONSTRAINT "Material_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaterialAudience" ADD CONSTRAINT "MaterialAudience_materialId_fkey" FOREIGN KEY ("materialId") REFERENCES "Material"("id") ON DELETE CASCADE ON UPDATE CASCADE;
