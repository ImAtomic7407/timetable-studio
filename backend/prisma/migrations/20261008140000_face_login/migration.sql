-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "method" TEXT NOT NULL DEFAULT 'password';

-- AlterTable
ALTER TABLE "FaceSettings" ADD COLUMN     "loginModelVersion" TEXT NOT NULL DEFAULT 'auraface-v1',
ADD COLUMN     "loginSimilarity" DOUBLE PRECISION NOT NULL DEFAULT 0.5;

-- CreateTable
CREATE TABLE "FaceLogin" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "modelVersion" TEXT NOT NULL,
    "templates" BYTEA NOT NULL,
    "templateCount" INTEGER NOT NULL,
    "quality" DOUBLE PRECISION NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "revokedWhy" TEXT,
    "lastUsedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FaceLogin_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FaceLoginDevice" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "publicKey" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "revokedWhy" TEXT,
    "failures" INTEGER NOT NULL DEFAULT 0,
    "failWindowStart" TIMESTAMP(3),
    "lockedUntil" TIMESTAMP(3),
    "lockouts" INTEGER NOT NULL DEFAULT 0,
    "lockoutsSince" TIMESTAMP(3),

    CONSTRAINT "FaceLoginDevice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FaceLoginConsent" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "noticeVersion" TEXT NOT NULL,
    "deviceId" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FaceLoginConsent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FaceLogin_userId_modelVersion_key" ON "FaceLogin"("userId", "modelVersion");

-- CreateIndex
CREATE INDEX "FaceLoginDevice_userId_idx" ON "FaceLoginDevice"("userId");

-- CreateIndex
CREATE INDEX "FaceLoginConsent_userId_idx" ON "FaceLoginConsent"("userId");

-- AddForeignKey
ALTER TABLE "FaceLogin" ADD CONSTRAINT "FaceLogin_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FaceLoginDevice" ADD CONSTRAINT "FaceLoginDevice_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
