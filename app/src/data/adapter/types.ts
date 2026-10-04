import type {
  AuditEntry, BatchSubject, PermissionMatrix, Room, Rule, Section, Stream,
  Subject, Substitution, Teacher, Timetable, User,
} from "../../domain/types";

/** Everything the app holds. The adapter is the only thing that knows where it lives. */
export type Snapshot = {
  streams: Stream[];
  sections: Section[];
  teachers: Teacher[];
  rooms: Room[];
  subjects: Subject[];
  batchSubjects: BatchSubject[];
  timetables: Timetable[];
  activeTimetableId: string | null;
  rules: Rule[];
  users: User[];
  permissions: PermissionMatrix;
  substitutions: Substitution[];
  audit: AuditEntry[];
};

export type Unsubscribe = () => void;

/**
 * Swap MockAdapter for HttpAdapter and nothing above this line changes.
 * Every write returns the whole snapshot so callers never guess at state.
 */
export interface DataAdapter {
  load(): Promise<Snapshot>;
  save(patch: Partial<Snapshot>): Promise<Snapshot>;
  reset(): Promise<Snapshot>;
  subscribe(onChange: (s: Snapshot) => void): Unsubscribe;
}
