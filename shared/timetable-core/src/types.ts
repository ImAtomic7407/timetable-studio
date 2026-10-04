export const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
export type Day = (typeof DAYS)[number];

export const PERIODS = [1, 2, 3, 4, 5, 6] as const;
export type Period = (typeof PERIODS)[number];

/** `${sectionId}|${day}|${period}` — the address of one slot in one timetable. */
export type CellKey = string;

export type Section = {
  id: string;
  name: string;
  program: string;
  year: number;
  section: string;
  homeRoomId?: string | null;
};

export type Teacher = {
  id: string;
  name: string;
  department: string;
  email: string;
  maxPerDay: number;
  maxPerWeek: number;
  unavailable: CellSlot[];
  prefersEarly: boolean;
  note: string;
  primarySubjectIds: string[];
  pool?: boolean;
  aliases?: string[];
};

export type CellSlot = { day: Day; period: Period };

export type Room = {
  id: string;
  name: string;
  kind: "room" | "lab" | "hall";
  capacity: number;
  shared: boolean;
};

export type Subject = {
  id: string;
  name: string;
  code: string;
  kind: "theory" | "lab" | "fixed";
  programs: string[];
  weeklyCount: number;
  eligibleTeacherIds: string[];
  credits?: number | null;
  category?: "core" | "pool";
};

export type Cell = {
  subjectId: string | null;
  teacherId: string | null;
  roomId: string | null;
  locked: boolean;
  note: string;
};

export const emptyCell = (): Cell => ({
  subjectId: null,
  teacherId: null,
  roomId: null,
  locked: false,
  note: "",
});

export type TimetableStatus = "draft" | "finalized" | "published" | "archived";

export type GridPeriodConfig = {
  n: number;
  start: string;
  end: string;
};

export type GridConfig = {
  days: Day[];
  periods: GridPeriodConfig[];
  lunchAfter: number;
  lastPeriodByYear: Record<string, number>;
  lastPeriodByDay: Partial<Record<Day, number>>;
};

export type TimetableConfig = {
  streams: Stream[];
  sections: Section[];
  teachers: Teacher[];
  rooms: Room[];
  subjects: Subject[];
  batchSubjects: BatchSubject[];
  rules: Rule[];
  grid: GridConfig;
};

export const CONFIG_KEYS = [
  "streams",
  "sections",
  "teachers",
  "rooms",
  "subjects",
  "batchSubjects",
  "rules",
  "grid",
] as const satisfies readonly (keyof TimetableConfig)[];

export type ConfigKey = (typeof CONFIG_KEYS)[number];

export type GenerationSummary = {
  at: string;
  by: string;
  outcome: "OPTIMAL" | "FEASIBLE" | "INFEASIBLE" | "UNKNOWN" | "ERROR";
  seconds: number;
  score: number | null;
  breakdown: { ruleId: string; weight: number; penalty: number; count: number }[];
  hardRulesBroken: number;
  diagnostics: string[];
};

export type Timetable = {
  id: string;
  name: string;
  note: string;
  status: TimetableStatus;
  version?: number;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  basedOnId: string | null;
  basedOnName: string | null;
  configFromId: string | null;
  configFromName: string | null;
  cells: Record<CellKey, Cell>;
  config: TimetableConfig;
  lastGeneration?: GenerationSummary | null;
};

export type PermissionMatrix = Record<string, any[]>;

export const gridEditable = (t: Timetable | null | undefined) =>
  t?.status === "draft" || t?.status === "finalized";
export const configEditable = (t: Timetable | null | undefined) => t?.status === "draft";

export const STAGE: Record<TimetableStatus, { label: string; blurb: string }> = {
  draft: { label: "Draft", blurb: "Setup and grid both open" },
  finalized: { label: "Finalized", blurb: "Setup sealed, grid still correctable" },
  published: { label: "Published", blurb: "Live for everyone, nothing editable" },
  archived: { label: "Archived", blurb: "Was live, replaced by a newer one" },
};

export type RuleSeverity = "hard" | "soft";

export const RULE_WALL = 100;
export const severityOf = (weight: number): RuleSeverity =>
  weight >= RULE_WALL ? "hard" : "soft";

export const WEIGHT_BANDS = [
  { min: 100, label: "Never allow", tone: "wall" },
  { min: 80, label: "Strongly prefer", tone: "strong" },
  { min: 55, label: "Prefer", tone: "prefer" },
  { min: 1, label: "If possible", tone: "light" },
  { min: 0, label: "Off", tone: "off" },
] as const;

export const weightBand = (weight: number) =>
  WEIGHT_BANDS.find((b) => weight >= b.min) ?? WEIGHT_BANDS[WEIGHT_BANDS.length - 1];

export type Rule = {
  id: string;
  name: string;
  description: string;
  weight: number;
  params: Record<string, number>;
  note: string;
};

export type Violation = {
  ruleId: string;
  ruleName: string;
  severity: RuleSeverity;
  weight: number;
  message: string;
  cellKeys: CellKey[];
};

export type Role = "dev" | "registrar" | "teacher";
export const ROLES: Role[] = ["dev", "registrar", "teacher"];

export const PERMISSIONS = [
  "grid.edit",
  "grid.lock",
  "timetable.read",
  "timetable.manage",
  "timetable.publish",
  "people.manage",
  "curriculum.manage",
  "resources.manage",
  "rules.manage",
  "users.manage",
  "audit.view",
  "impersonate",
  "logs.view",
  "leave.approve",
  "leave.request",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export type Theme = "light" | "dark";

export type User = {
  id: string;
  username: string;
  name: string;
  email: string;
  role: Role;
  passwordHash: string;
  mustChangePassword: boolean;
  teacherId: string | null;
  /** The teacher's employee code, which is how a server account names its teacher. */
  teacherCode?: string | null;
  lastLoginAt: string | null;
  active: boolean;
  theme: Theme;
  qrCode?: string;
};

export type AuditEntry = {
  id: string;
  at: string;
  actor: string;
  onBehalfOf: string | null;
  action: string;
  detail: string;
};

export type Substitution = {
  id: string;
  date: string;
  cellKey: CellKey;
  absentTeacherId: string;
  coverTeacherId: string | null;
  reason: string;
  status: "open" | "covered" | "cancelled";
};

export type Stream = {
  id: string;
  name: string;
  code: string;
  durationYears?: number;
  managerUserId: string | null;
  periodsPerDay: number;
  daysPerWeek: number;
  note: string;
};

export type BatchSubject = {
  sectionId: string;
  subjectId: string;
  weeklyCount: number;
  teacherId: string | null;
  roomId: string | null;
  preferredPeriods: number[];
  avoidPeriods: number[];
  requiresConsecutive: boolean;
  combinedWithSectionId: string | null;
  note: string;
  /**
   * Slots this class always sits in, the same week after week — the college
   * decided them, not the generator. Foundation & Mentoring on Saturday at
   * period 3 and the Activity gathering at period 4 are the two we have.
   *
   * A class with fixed slots is placed there before anything else runs and
   * cannot be moved by generating again; `weeklyCount` still says how many
   * periods it gets, so a class with one fixed slot and a count of 1 is
   * completely decided.
   */
  fixedSlots?: CellSlot[];
};

export const batchKey = (sectionId: string, subjectId: string) => `${sectionId}::${subjectId}`;
