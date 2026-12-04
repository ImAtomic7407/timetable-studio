-- Special rules: any rule can be marked so its breaks are shown in their own colour.
-- Null = never set; the app's default for the rule applies.
ALTER TABLE "ConstraintConfig" ADD COLUMN "special" BOOLEAN;

-- The owner asked (2026-10-09) for both clash rules to stand at full weight again.
UPDATE "ConstraintConfig" c SET "weight" = 100, "isHard" = true
  FROM "ConstraintRule" r
 WHERE c."ruleId" = r."id" AND r."key" IN ('teacher_clash', 'room_clash')
   AND c."scope" = 'GLOBAL' AND c."scopeId" IS NULL AND c."weight" IS DISTINCT FROM 100;
