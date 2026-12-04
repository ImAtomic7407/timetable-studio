-- The wording studio: screen text the office rewrote or hid (services/uiText.ts).
CREATE TABLE "UiText" (
    "id" TEXT NOT NULL,
    "app" TEXT NOT NULL,
    "place" TEXT NOT NULL,
    "original" TEXT NOT NULL,
    "text" TEXT,
    "hidden" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UiText_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "UiText_app_place_original_key" ON "UiText"("app", "place", "original");
