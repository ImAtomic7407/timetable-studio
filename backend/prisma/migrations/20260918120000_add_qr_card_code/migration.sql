-- AlterTable
ALTER TABLE "QrCredential" ADD COLUMN "codeHash" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "QrCredential_codeHash_key" ON "QrCredential"("codeHash");
