-- Writes made on a phone away from the server and sent later (docs/superpowers/specs/2026-11-20-offline-app-design.md, section 8).
-- A repeated Idempotency-Key from the same user gets the first answer back and writes nothing twice.
CREATE TABLE "IdempotentReply" (
    "key" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "status" INTEGER NOT NULL,
    "body" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IdempotentReply_pkey" PRIMARY KEY ("userId","key")
);
CREATE INDEX "IdempotentReply_createdAt_idx" ON "IdempotentReply"("createdAt");

-- A register whose marks were made on a phone away from the server.
ALTER TABLE "ClassAttendance" ADD COLUMN "offline" BOOLEAN NOT NULL DEFAULT false;

-- A phone's mark key is worked out from the card key ring, so only these numbers are kept.
ALTER TABLE "KnownDevice" ADD COLUMN "markKeyVersion" INTEGER,
ADD COLUMN "markRev" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN "revokedAt" TIMESTAMP(3);

-- Every item a phone sent from its waiting list, kept for good.
CREATE TABLE "QueuedItem" (
    "userId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "deviceHash" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "payload" TEXT NOT NULL,
    "madeAt" TIMESTAMP(3) NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "applied" BOOLEAN NOT NULL,
    "status" INTEGER NOT NULL,
    "body" JSONB NOT NULL,

    CONSTRAINT "QueuedItem_pkey" PRIMARY KEY ("userId","itemId")
);
CREATE INDEX "QueuedItem_receivedAt_idx" ON "QueuedItem"("receivedAt");
