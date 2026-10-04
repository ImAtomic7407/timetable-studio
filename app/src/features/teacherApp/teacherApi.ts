import { apiRequest, getToken } from "../../data/api/apiClient";

/** Mirrors backend/src/services/messages.ts. */
/** "notice" is a line the system writes when a cover or leave changes. */
export type MessageKind = "text" | "cover.accepted" | "cover.declined" | "cover.answer" | "notice";
export type Message = {
  id: string;
  kind: MessageKind;
  body: string;
  from: "teacher" | "office";
  authorName: string | null;
  coverId: string | null;
  createdAt: string;
  /** Read by the other side. */
  read: boolean;
};

export type CoverDecline = { note: string; at: string; answer: "keep" | null };

export type MyCover = {
  id: string;
  date: string;
  period: number;
  start: string;
  end: string;
  sectionId: string;
  sectionName: string;
  subjectName: string;
  roomName: string | null;
  absentName: string;
  /** The class has begun, so it can no longer be declined. */
  started: boolean;
  /** When the teacher said they will take it. */
  accepted: string | null;
  declined: CoverDecline | null;
};

/** A reason shorter than this is not a reason. */
export const MIN_DECLINE_NOTE = 10;
export const MIN_PASSWORD = 8;

const post = (body: unknown = {}) => ({ method: "POST", body: JSON.stringify(body) });

/** Messages, covers and password changes all need a signed-in server session. */
export const serverSession = () => !!getToken();

export const teacherApi = {
  thread: () => apiRequest<Message[]>("/api/messages/mine"),
  read: () => apiRequest<Message[]>("/api/messages/mine/read", post()),
  send: (body: string) => apiRequest<Message[]>("/api/messages/mine", post({ body })),
  covers: (date?: string) => apiRequest<MyCover[]>(`/api/messages/mine/covers${date ? `?date=${date}` : ""}`),
  /** Several days at once, for My week. */
  coversOn: (dates: string[]) => apiRequest<MyCover[]>(`/api/messages/mine/covers?dates=${dates.join(",")}`),
  /** The covers the conversation mentions, as they stand now. */
  coversById: (ids: string[]) => apiRequest<MyCover[]>(`/api/messages/mine/covers/by-id?ids=${ids.map(encodeURIComponent).join(",")}`),
  accept: (coverId: string) =>
    apiRequest<MyCover[]>(`/api/messages/mine/covers/${encodeURIComponent(coverId)}/accept`, post()),
  decline: (coverId: string, body: string) =>
    apiRequest<MyCover[]>(`/api/messages/mine/covers/${encodeURIComponent(coverId)}/decline`, post({ body })),
  changePassword: (current: string, next: string) => apiRequest<void>("/api/auth/me/password", post({ current, next })),
};
