import { apiRequest } from "../../api/apiClient";
import type { Cell, CellKey, TimetableConfig } from "../../../domain/types";
import type { TimetableCreateInput, TimetablePort, VariationResult } from "./timetablePort";
import { isSummary, toAppTimetable } from "./timetableMap";

const base = "/api/timetables";
const post = (path: string, body?: unknown) =>
  apiRequest<unknown>(path, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });

export const httpTimetablePort: TimetablePort = {
  /**
   * The list endpoint returns summaries; the app works on whole timetables, so
   * each is fetched in full. A college keeps a handful at a time, which makes
   * this a few requests rather than a design problem.
   */
  async list() {
    const rows = await apiRequest<unknown>(base);
    if (!Array.isArray(rows)) throw new Error("The server sent a timetable list this app cannot read");
    return Promise.all(rows.filter(isSummary).map((r) => this.get(r.id)));
  },

  async get(id) {
    return toAppTimetable(await apiRequest<unknown>(`${base}/${id}`));
  },

  async create(input: TimetableCreateInput) {
    return toAppTimetable(await post(base, {
      name: input.name,
      note: input.note,
      ...(input.wholeCollege ? { wholeCollege: true } : {
        ...(input.fromId ? { fromId: input.fromId } : {}),
        ...(input.configFromId ? { configFromId: input.configFromId } : {}),
      }),
    }));
  },

  async rename(id, name) {
    return toAppTimetable(await apiRequest<unknown>(`${base}/${id}`, {
      method: "PATCH", body: JSON.stringify({ name }),
    }));
  },

  patchCells(id: string, version: number, changes: Record<CellKey, Cell>) {
    return apiRequest<{ version: number; updatedAt: string }>(`${base}/${id}/cells`, {
      method: "PATCH", body: JSON.stringify({ version, changes }),
    });
  },

  patchConfig(id: string, version: number, config: Partial<TimetableConfig>) {
    return apiRequest<{ version: number; config: TimetableConfig }>(`${base}/${id}/config`, {
      method: "PATCH", body: JSON.stringify({ version, config }),
    });
  },

  async duplicate(id, name) { return toAppTimetable(await post(`${base}/${id}/duplicate`, { name })); },
  async importConfig(id, sourceId) { return toAppTimetable(await post(`${base}/${id}/import-config`, { sourceId })); },
  async finalize(id) { return toAppTimetable(await post(`${base}/${id}/finalize`)); },
  async reopen(id) { return toAppTimetable(await post(`${base}/${id}/reopen`)); },
  async publish(id) { return toAppTimetable(await post(`${base}/${id}/publish`)); },

  async remove(id) {
    await apiRequest<void>(`${base}/${id}`, { method: "DELETE" });
  },

  variations(id, req) {
    return post(`${base}/${id}/variations`, req) as Promise<VariationResult>;
  },

  async generate(id) {
    const res = await post(`${base}/${id}/generate`, {});
    const timetable = typeof res === "object" && res !== null && "timetable" in res ? res.timetable : null;
    return toAppTimetable(timetable);
  },
};
