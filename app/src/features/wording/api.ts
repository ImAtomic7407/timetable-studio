import { apiPublicGet, apiRequest } from "../../data/api/apiClient";
import type { Change, SaveBody } from "./match";

/** The saved words (public: the sign-in page reads them too). */
export async function loadChanges(): Promise<Change[]> {
  const r = await apiPublicGet<{ changes?: Change[] }>("/api/ui-text");
  return Array.isArray(r?.changes) ? r.changes : [];
}

export const saveChange = (body: SaveBody) =>
  apiRequest<Change>("/api/ui-text", { method: "PUT", body: JSON.stringify(body) });

export const removeChange = (id: string) =>
  apiRequest<{ removed: boolean }>(`/api/ui-text/${encodeURIComponent(id)}`, { method: "DELETE" });

/** Whether this person may change words. Any failure is "no". */
export async function fetchEditsWords(): Promise<boolean> {
  try {
    const me = await apiRequest<{ editsWords?: boolean }>("/api/auth/me");
    return me?.editsWords === true;
  } catch {
    return false;
  }
}
