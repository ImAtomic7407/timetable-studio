import { apiRequest } from "../../data/api/apiClient";
import type { Notice } from "../ops/leaveApi";

/** A notice the office sent to this teacher by name (`/api/notices`): never who else it went to. */
export type OfficeNotice = { id: string; title: string; body: string; until: string | null; authorName: string; createdAt: string };

const enc = encodeURIComponent;
export const officeNoticesApi = {
  list: () => apiRequest<{ notices: OfficeNotice[] }>("/api/notices").then((r) => r.notices),
  one: (id: string) => apiRequest<OfficeNotice>(`/api/notices/${enc(id)}`),
};

/** A notification that points at one notice (`link: "notice"` with its id). */
export const opensNotice = (n: Pick<Notice, "link" | "subjectId">) => n.link === "notice" && !!n.subjectId;
