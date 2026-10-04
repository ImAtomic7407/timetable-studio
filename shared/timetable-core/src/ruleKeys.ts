/**
 * App rule id → backend ConstraintRule.key. The app and the server both cross
 * between the two spellings through this one table; see the app's ruleMap.ts
 * for why the vocabularies differ.
 */
export const RULE_KEY_BY_ID: Record<string, string> = {
  // the same constraint, spelled two ways
  "teacher-clash": "teacher_clash",
  "room-clash": "room_clash",
  "teacher-unavailable": "teacher_availability",
  "required-classes": "subject_weekly_quota",
  "lab-in-lab": "pinned_lab_room",
  "teacher-daily-load": "teacher_daily_cap",
  "teacher-weekly-load": "teacher_weekly_cap",
  "no-first-period-free": "free_period_not_first",
  "free-period-placement": "free_period_prefer_last",
  "teacher-breaks": "max_consecutive",
  // catalog rows added for the app's rule book
  "teacher-assigned": "teacher_assigned",
  "room-assigned": "room_assigned",
  "subject-once-a-day": "subject_once_a_day",
  "no-double-free": "no_double_free",
  "teacher-load-fairness": "teacher_load_fairness",
  "free-period-fairness": "free_period_fairness",
  "preferred-periods": "preferred_periods",
  "teacher-day-balance": "teacher_day_balance",
  "spread-across-periods": "subject_period_rotation",
  "teacher-mixed-day": "teacher_mixed_day",
};
