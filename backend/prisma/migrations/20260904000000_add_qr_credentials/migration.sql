-- CreateTable
CREATE TABLE "QrCredential" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "secretHash" TEXT NOT NULL,
    "issuedByUserId" TEXT,
    "revokedAt" TIMESTAMP(3),
    "lastUsedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QrCredential_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "QrCredential_secretHash_key" ON "QrCredential"("secretHash");

-- CreateIndex
CREATE INDEX "QrCredential_userId_idx" ON "QrCredential"("userId");

-- AddForeignKey
ALTER TABLE "QrCredential" ADD CONSTRAINT "QrCredential_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
