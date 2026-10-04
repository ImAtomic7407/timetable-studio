import { apiRequest } from "../../data/api/apiClient";

/** Mirrors backend/src/services/leave.ts and notifications.ts. */
export type LeavePart = "full" | "first_half" | "second_half";
export type LeaveStatus = "pending" | "approved" | "declined" | "cancelled";

export type Leave = {
  id: string;
  teacherKey: string;
  teacherName: string;
  fromDate: string;
  toDate: string;
  part: LeavePart;
  reason: string;
  status: LeaveStatus;
  askedByTeacher: boolean;
  requestedBy: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string;
  createdAt: string;
};

export type LeaveInput = { fromDate: string; toDate?: string; part?: LeavePart; reason?: string };

export type Notice = {
  id: string;
  kind: string;
  title: string;
  body: string;
  link: string | null;
  /** What it is about (a cover, a leave request …). */
  subjectId?: string | null;
  read: boolean;
  createdAt: string;
};
export type Notices = { unread: number; items: Notice[] };

const post = (body: unknown = {}) => ({ method: "POST", body: JSON.stringify(body) });

export const leaveApi = {
  all: () => apiRequest<{ today: string; leave: Leave[] }>("/api/leave"),
  add: (input: LeaveInput & { teacherKey: string }) => apiRequest<Leave>("/api/leave", post(input)),
  decide: (id: string, approve: boolean, note?: string) =>
    apiRequest<Leave>(`/api/leave/${id}/decision`, post({ approve, note })),
  cancel: (id: string) => apiRequest<Leave>(`/api/leave/${id}/cancel`, post()),
  mine: () =>
    apiRequest<{ today: string; teacher: { key: string; name: string } | null; leave: Leave[] }>("/api/leave/mine"),
  ask: (input: LeaveInput) => apiRequest<Leave>("/api/leave/mine", post(input)),
};

export const noticesApi = {
  list: () => apiRequest<Notices>("/api/notifications"),
  read: (id: string) => apiRequest<Notices>(`/api/notifications/${id}/read`, post()),
  readAll: () => apiRequest<Notices>("/api/notifications/read-all", post()),
};

// ---- Wording --------------------------------------------------------------------

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const parse = (d: string) => {
  const [y, m, day] = d.split("-").map(Number);
  return new Date(y, m - 1, day);
};

/** "Mon 21 Sep". */
export const dayLabel = (d: string) => {
  const x = parse(d);
  return `${DAYS[x.getDay()]} ${x.getDate()} ${MONTHS[x.getMonth()]}`;
};

/** Calendar days from `from` to `to`, both counted. */
export const daysBetween = (from: string, to: string) =>
  Math.round((parse(to).getTime() - parse(from).getTime()) / 86_400_000) + 1;

export const PART_LABEL: Record<LeavePart, string> = { full: "Whole day", first_half: "Morning", second_half: "Afternoon" };

/** "Mon 21 Sep · Morning", "Mon 21 – Wed 23 Sep · 3 days". */
export function leaveWhen(l: Pick<Leave, "fromDate" | "toDate" | "part">) {
  if (l.fromDate === l.toDate) return l.part === "full" ? dayLabel(l.fromDate) : `${dayLabel(l.fromDate)} · ${PART_LABEL[l.part]}`;
  const a = parse(l.fromDate);
  const b = parse(l.toDate);
  const start = a.getMonth() === b.getMonth() ? `${DAYS[a.getDay()]} ${a.getDate()}` : dayLabel(l.fromDate);
  return `${start} – ${dayLabel(l.toDate)} · ${daysBetween(l.fromDate, l.toDate)} days`;
}

export const STATUS_WORD: Record<LeaveStatus, string> = {
  pending: "Waiting",
  approved: "Approved",
  declined: "Declined",
  cancelled: "Cancelled",
};

/** "just now", "12 min ago", "3 h ago", "Mon 21 Sep". */
export function ago(iso: string, now = Date.now()) {
  const min = Math.round((now - new Date(iso).getTime()) / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  if (min < 24 * 60) return `${Math.round(min / 60)} h ago`;
  const d = new Date(iso);
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/** Today on the local calendar, "YYYY-MM-DD". */
export const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
