import { apiRequest } from "../../data/api/apiClient";
import type { Message } from "../teacherApp/teacherApi";

/** Mirrors the office half of backend/src/services/messages.ts. */
export type ThreadSummary = { userId: string; name: string; last: Message; unread: number; waiting: boolean };
export type OfficeThread = { userId: string; name: string; messages: Message[]; waiting: string[] };

const post = (body: unknown) => ({ method: "POST", body: JSON.stringify(body) });

export const messagesApi = {
  threads: () => apiRequest<ThreadSummary[]>("/api/messages/threads"),
  /** Opening a conversation marks the teacher's messages read. */
  thread: (userId: string) => apiRequest<OfficeThread>(`/api/messages/threads/${encodeURIComponent(userId)}`),
  send: (userId: string, body: string) => apiRequest<OfficeThread>(`/api/messages/threads/${encodeURIComponent(userId)}`, post({ body })),
  answer: (coverId: string, answer: "let_off" | "keep", note?: string) =>
    apiRequest<OfficeThread | null>(`/api/messages/covers/${encodeURIComponent(coverId)}/answer`, post({ answer, note })),
};
