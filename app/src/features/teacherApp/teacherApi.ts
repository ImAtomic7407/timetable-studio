import { apiBlob, apiRequest, getToken } from "../../data/api/apiClient";
import type { Material, TeachingClass } from "./material";
import type { homeworkBody, homeworkChange, MyHomework } from "./homework";
import { dropOutbox, isWaitingUpload, mergeOutbox, outboxFile } from "../../native/outbox";
import { driveConfig, uploadBlob } from "../files/uploadApi";
import type { Picked } from "../files/picked";
import type { FileRef, UploadOut } from "../files/types";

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

/** Send one picked file to the college (files/uploadApi.ts); `key` makes a repeat give the same upload back. */
export const uploadFile = (p: Picked, key?: string): Promise<UploadOut> => {
  if (!p.file) throw new Error(`${p.name} is already on the post`);
  return uploadBlob({ body: p.file, name: p.name, preview: p.preview }, key);
};
export { driveConfig };

/** The address of one file of a post. `inline` opens it in the browser; `preview` is a picture's small copy. */
export function fileUrl(area: "materials" | "class-board", postId: string, fileId: string, opts: { inline?: boolean; preview?: boolean } = {}): string {
  const base = area === "materials" ? "/api/materials/mine" : "/api/class-board/homework";
  const q = opts.preview ? "?preview=1" : opts.inline ? "?inline=1" : "";
  return `${base}/${encodeURIComponent(postId)}/files/${encodeURIComponent(fileId)}${q}`;
}

const withKey = (body: unknown, method: string, key?: string): RequestInit =>
  ({ method, body: JSON.stringify(body), ...(key ? { headers: { "Idempotency-Key": key } } : {}) });

/** Study material (backend/src/services/materials.ts). Files go up first (`uploadNew`), then the post names them. */
export const materialApi = {
  classes: () => apiRequest<TeachingClass[]>("/api/materials/classes"),
  // Posts with no answer wait in the teacher's sealed outbox and show in the list until they go up.
  list: async () => mergeOutbox(await apiRequest<Material[]>("/api/materials/mine")),
  create: (body: { title?: string; note?: string; classIds: string[]; files: FileRef[] }, key?: string) =>
    apiRequest<Material>("/api/materials/mine", withKey(body, "POST", key)),
  update: (id: string, body: { title?: string; note?: string; classIds?: string[]; files?: FileRef[] }, key?: string) =>
    apiRequest<Material>(`/api/materials/mine/${encodeURIComponent(id)}`, withKey(body, "PATCH", key)),
  remove: (id: string) => (isWaitingUpload({ id }) ? dropOutbox(id) : apiRequest<void>(`/api/materials/mine/${encodeURIComponent(id)}`, { method: "DELETE" })),
  file: (id: string, fileId: string, inline = false) =>
    isWaitingUpload({ id }) ? outboxFile(id, fileId) : apiBlob(fileUrl("materials", id, fileId, { inline })),
};

/** Homework with files (backend/src/services/classBoard.ts); notices and the rest stay in `boardApi`. */
export const homeworkApi = {
  create: (body: ReturnType<typeof homeworkBody>, key?: string) =>
    apiRequest<MyHomework>("/api/class-board/homework", withKey(body, "POST", key)),
  update: (id: string, body: ReturnType<typeof homeworkChange>, key?: string) =>
    apiRequest<MyHomework>(`/api/class-board/homework/${encodeURIComponent(id)}`, withKey(body, "PATCH", key)),
  file: (id: string, fileId: string, inline = false) => apiBlob(fileUrl("class-board", id, fileId, { inline })),
};
