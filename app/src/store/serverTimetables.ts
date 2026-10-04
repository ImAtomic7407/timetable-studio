import { useCallback, useEffect, useRef, useState } from "react";
import { useLive } from "../data/api/live";
import { ApiError } from "../data/api/apiClient";
import { getTimetablePort } from "../data/domains/registry";
import type { TimetablePort } from "../data/domains/timetables/timetablePort";
import { emptyCell, type Cell, type CellKey, type Timetable, type TimetableConfig } from "../domain/types";

type Toast = (text: string, tone?: "ok" | "bad" | "info") => void;

const openKey = (username: string) => `cts.openTimetable.${username}`;

function readOpen(username: string): string | null {
  try { return localStorage.getItem(openKey(username)); } catch { return null; }
}
function writeOpen(username: string, id: string) {
  try { localStorage.setItem(openKey(username), id); } catch { /* storage blocked: the choice lasts this tab */ }
}

const describe = (err: unknown) => (err instanceof Error ? err.message : String(err));

const sameCell = (a: Cell, b: Cell) =>
  a.subjectId === b.subjectId && a.teacherId === b.teacherId && a.roomId === b.roomId
  && a.locked === b.locked && a.note === b.note;

/** Only the slots whose contents differ, so a save sends what changed and nothing more. */
export function changedCells(next: Record<CellKey, Cell>, prev: Record<CellKey, Cell>): Record<CellKey, Cell> {
  const out: Record<CellKey, Cell> = {};
  for (const key of new Set([...Object.keys(next), ...Object.keys(prev)])) {
    const now = next[key] ?? emptyCell();
    if (!sameCell(now, prev[key] ?? emptyCell())) out[key] = now;
  }
  return out;
}

/**
 * Timetables held by the server, for the store to lay over the local snapshot.
 *
 * Edits show at once and are sent in the background, one request at a time, so
 * each carries the version the one before it produced — rapid edits never trip
 * over their own previous save. When the server refuses a write, its own copy
 * of that timetable is fetched back and the reason is shown.
 */
export function useServerTimetables(enabled: boolean, username: string | null, toast: Toast) {
  const [timetables, setTimetables] = useState<Timetable[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const versions = useRef(new Map<string, number>());
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const put = useCallback((t: Timetable) => {
    versions.current.set(t.id, t.version ?? 1);
    setTimetables((list) => (list.some((x) => x.id === t.id)
      ? list.map((x) => (x.id === t.id ? t : x))
      : [...list, t]));
  }, []);

  const enqueue = useCallback(<T,>(job: () => Promise<T>): Promise<T> => {
    const run = queue.current.then(job, job);
    queue.current = run.catch(() => undefined);
    return run;
  }, []);

  const refresh = useCallback(async () => {
    const list = await getTimetablePort().list();
    for (const t of list) versions.current.set(t.id, t.version ?? 1);
    setTimetables(list);
    return list;
  }, []);

  useEffect(() => {
    if (!enabled || !username) {
      setTimetables([]);
      setActiveId(null);
      return;
    }
    let live = true;
    refresh()
      .then((list) => {
        if (!live) return;
        const saved = readOpen(username);
        const pick = list.find((t) => t.id === saved) ?? list.find((t) => t.status === "draft") ?? list[0];
        setActiveId(pick?.id ?? null);
      })
      .catch((err) => { if (live) toast(`Could not load the timetables — ${describe(err)}`, "bad"); });
    return () => { live = false; };
  }, [enabled, username, refresh, toast]);

  // Someone else saved, published or made a timetable: everyone looks at the
  // same one. In the queue, so it never lands between a save and its answer.
  useLive(["timetables"], () => {
    if (enabled && username) void enqueue(refresh).catch(() => undefined);
  });

  const open = useCallback((id: string) => {
    setActiveId(id);
    if (username) writeOpen(username, id);
  }, [username]);

  const recover = useCallback(async (id: string, err: unknown) => {
    const clash = err instanceof ApiError && err.code === "version_conflict";
    toast(clash ? "Someone else changed this timetable — reloaded" : describe(err), "bad");
    try {
      put(await getTimetablePort().get(id));
    } catch {
      // The toast already says what went wrong; the next edit will try again.
    }
  }, [put, toast]);

  const saveCells = useCallback((id: string, next: Record<CellKey, Cell>, prev: Record<CellKey, Cell>) => {
    const changes = changedCells(next, prev);
    if (Object.keys(changes).length === 0) return Promise.resolve();
    setTimetables((list) => list.map((t) => (t.id === id ? { ...t, cells: next } : t)));
    return enqueue(async () => {
      try {
        const res = await getTimetablePort().patchCells(id, versions.current.get(id) ?? 1, changes);
        versions.current.set(id, res.version);
        setTimetables((list) => list.map((t) =>
          (t.id === id ? { ...t, version: res.version, updatedAt: res.updatedAt } : t)));
      } catch (err) {
        await recover(id, err);
      }
    });
  }, [enqueue, recover]);

  const saveConfig = useCallback((id: string, patch: Partial<TimetableConfig>) => {
    setTimetables((list) => list.map((t) => (t.id === id ? { ...t, config: { ...t.config, ...patch } } : t)));
    return enqueue(async () => {
      try {
        const res = await getTimetablePort().patchConfig(id, versions.current.get(id) ?? 1, patch);
        versions.current.set(id, res.version);
        setTimetables((list) => list.map((t) => (t.id === id ? { ...t, version: res.version } : t)));
        return true;
      } catch (err) {
        await recover(id, err);
        return false;
      }
    });
  }, [enqueue, recover]);

  /**
   * Stage changes, copies and generation wait behind any save still on its way,
   * so they act on what the person last saw. A refusal becomes a toast naming
   * the action, and the caller gets null.
   */
  const act = useCallback(<T,>(what: string, job: (port: TimetablePort) => Promise<T>): Promise<T | null> =>
    enqueue(async () => {
      try {
        return await job(getTimetablePort());
      } catch (err) {
        toast(`Could not ${what} — ${describe(err)}`, "bad");
        return null;
      }
    }), [enqueue, toast]);

  return { timetables, activeId, open, refresh, put, saveCells, saveConfig, act };
}
