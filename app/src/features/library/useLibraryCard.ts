import { useCallback, useEffect, useMemo, useState } from "react";
import { durationText, monthName } from "@core";
import { useLive } from "../../data/api/live";
import { useStore } from "../../store/store";
import type { FixIn, GiveIn } from "./LibraryPart";
import { libraryApi, type LibraryCard } from "./library";

/** A student's library hours as their page needs them; null for a reader who may not see them. */
export type LibraryView = {
  card: LibraryCard | null;
  error: boolean;
  /** library.hours: may add or take back hours. */
  canGive: boolean;
  /** library.desk: may set a day's total. */
  canFix: boolean;
  onGive: (b: GiveIn) => Promise<unknown> | void;
  onFix: (day: string, b: FixIn) => Promise<unknown> | void;
};

/**
 * Loads a student's library hours for those who run the desk (library.desk) or
 * give hours (library.hours). Nobody else gets anything: null, and no request.
 */
export function useLibraryCard(studentId: string): LibraryView | null {
  const { serverKeys, toast } = useStore();
  const canGive = !!serverKeys?.includes("library.hours");
  const canFix = !!serverKeys?.includes("library.desk");
  const [card, setCard] = useState<LibraryCard | null>(null);
  const [error, setError] = useState(false);

  const load = useCallback(() => {
    if (!canGive && !canFix) return;
    libraryApi.card(studentId).then((c) => { setCard(c); setError(false); }, () => setError(true));
  }, [studentId, canGive, canFix]);
  useEffect(load, [load]);
  useLive(["library"], load);

  return useMemo(() => (!canGive && !canFix) ? null : {
    card, error, canGive, canFix,
    onGive: async (b: GiveIn) => {
      await libraryApi.give(studentId, b);
      toast(`${b.minutes < 0 ? "Took back" : "Added"} ${durationText(b.minutes)} ${b.minutes < 0 ? "from" : "for"} ${monthName(b.month)}.`, "ok");
      load();
    },
    onFix: async (day: string, b: FixIn) => {
      await libraryApi.fixDay(studentId, day, b);
      toast(`Day set to ${durationText(b.minutes)}. The scans are kept as they were.`, "ok");
      load();
    },
  }, [card, error, canGive, canFix, studentId, toast, load]);
}
