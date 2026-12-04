import { apiRequest } from "../../data/api/apiClient";
import type { Day } from "../../domain/types";

/** Mirrors backend/src/services/attendance.ts. */
export type TeacherStatus = "not_in" | "on_time" | "late" | "half_day" | "on_leave";

export type DayPeriod = {
  period: number;
  start: string;
  end: string;
  sectionId: string;
  sectionName: string;
  subjectName: string;
  roomName: string | null;
};

export type AttendanceTeacher = {
  key: string;
  name: string;
  code: string;
  streams: string[];
  status: TeacherStatus;
  arrivedAt: string | null;
  minutesLate: number;
  method: "scan" | "typed_code" | "by_hand" | "face" | null;
  /** Approved leave that day, if any. */
  leave: "full" | "first_half" | "second_half" | null;
  classes: DayPeriod[];
};

export type NeedsCover = DayPeriod & {
  teacherKey: string;
  teacherName: string;
  reason: "not_in" | "on_leave";
  started: boolean;
};

export type Times = { onTimeUntil: string; halfDayAfter: string };

export type AttendanceDay = {
  date: string;
  weekday: Day | null;
  now: string;
  isToday: boolean;
  timetable: { id: string; name: string } | null;
  times: Times & { changedForDay: boolean; standing: Times };
  counts: Record<TeacherStatus, number> & { total: number };
  teachers: AttendanceTeacher[];
  needsCover: NeedsCover[];
  deskMarking: DeskMarking;
};

/** How teachers are marked at the desk. Marking by hand from the list always works. */
export type DeskMarking = "card" | "face" | "card_or_face";

export type ScanResult = {
  /** "test": the developer's face, recognised and not stored. */
  outcome: "marked" | "already" | "test";
  teacher: { key: string; name: string };
  status: TeacherStatus;
  arrivedAt: string | null;
  minutesLate: number;
};

const post = (body: unknown) => ({ method: "POST", body: JSON.stringify(body) });

export const attendanceApi = {
  day: (date?: string) => apiRequest<AttendanceDay>(`/api/attendance/day${date ? `?date=${date}` : ""}`),
  scan: (code: string) => apiRequest<ScanResult>("/api/attendance/scan", post({ code })),
  mark: (input: { teacherKey: string; status?: TeacherStatus; at?: string; date?: string }) =>
    apiRequest<AttendanceDay>("/api/attendance/marks", post(input)),
  /** Two reads of the face in the box. Only the name and arrival come back. */
  face: (body: { modelVersion: string; dtype: "f32"; templates: string[] }) =>
    apiRequest<ScanResult>("/api/attendance/face", post(body)),
  deskMarking: (deskMarking: DeskMarking) =>
    apiRequest<{ deskMarking: DeskMarking }>("/api/attendance/desk-marking", { method: "PUT", body: JSON.stringify({ deskMarking }) }),
  times: (change: Partial<Times> & { date?: string; reset?: boolean }) =>
    apiRequest<AttendanceDay>("/api/attendance/times", { method: "PATCH", body: JSON.stringify(change) }),
};

/** "08:52" from an ISO instant, on the local clock. */
export const clock = (iso: string | null) =>
  iso ? new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false }) : "";

export const STATUS_LABEL: Record<TeacherStatus, string> = {
  not_in: "Not in yet",
  on_time: "On time",
  late: "Late",
  half_day: "Half day",
  on_leave: "On leave",
};
