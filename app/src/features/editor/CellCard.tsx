import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiRequest } from "../../data/api/apiClient";
import { useLive } from "../../data/api/live";
import { useStore } from "../../store/store";
import { openRegisterNext } from "../records/RecordsPage";
import { parseCellKey, type CellKey } from "../../domain/types";
import { indexWeek, registerLine, shortDate, type WeekLive } from "./weekLive";

/** How long a pointer rests on a cell before its card opens; a long press on a touch screen. */
const REST_MS = 900;
const PRESS_MS = 550;

/**
 * This week's registers, stand-ins and class strength for the published timetable,
 * for an account that may read attendance records. Kept fresh by live updates.
 */
export function useWeekLive(on: boolean) {
  const [week, setWeek] = useState<WeekLive | null>(null);
  const load = useCallback(() => {
    if (!on) return;
    apiRequest<WeekLive>("/api/attendance-records/week").then(setWeek).catch(() => setWeek(null));
  }, [on]);
  useEffect(() => { if (on) load(); else setWeek(null); }, [on, load]);
  useLive(["class-attendance", "cover"], () => load());
  return useMemo(() => (week ? indexWeek(week) : null), [week]);
}

type Open = { key: CellKey; x: number; y: number; w: number; h: number };

/** Pointer handlers for the grid's cells and the card they open. */
export function useCellCard() {
  const [open, setOpen] = useState<Open | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const stop = () => window.clearTimeout(timer.current);
  const later = (fn: () => void, ms: number) => { stop(); timer.current = window.setTimeout(fn, ms); };
  const show = (key: CellKey, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    setOpen({ key, x: r.left, y: r.top, w: r.width, h: r.height });
  };

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(null);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    const outside = (e: PointerEvent) => { if (!(e.target as Element | null)?.closest?.(".cell-card")) close(); };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);
  useEffect(() => stop, []);

  const cellProps = (key: CellKey) => ({
    onPointerEnter: (e: React.PointerEvent<HTMLElement>) => {
      if (e.pointerType !== "mouse") return;
      const el = e.currentTarget;
      later(() => show(key, el), open ? 250 : REST_MS);
    },
    onPointerLeave: (e: React.PointerEvent<HTMLElement>) => {
      if (e.pointerType !== "mouse") return;
      later(() => setOpen(null), 200);
    },
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if (e.pointerType === "mouse") { stop(); setOpen(null); return; }
      const el = e.currentTarget;
      later(() => show(key, el), PRESS_MS);
    },
    onPointerUp: (e: React.PointerEvent<HTMLElement>) => { if (e.pointerType !== "mouse") stop(); },
    onPointerCancel: stop,
  });
  const cardProps = {
    onPointerEnter: stop,
    onPointerLeave: (e: React.PointerEvent<HTMLElement>) => { if (e.pointerType === "mouse") later(() => setOpen(null), 200); },
  };
  return { open, close: () => setOpen(null), cellProps, cardProps };
}

const CARD_W = 288;

/** More about one class than the cell has room for, and how it went this week. */
export function CellCard({ at, week, onClose, hold }: {
  at: Open;
  week: ReturnType<typeof useWeekLive>;
  onClose: () => void;
  hold: { onPointerEnter: () => void; onPointerLeave: (e: React.PointerEvent<HTMLElement>) => void };
}) {
  const { activeTimetable, maps, setRoute } = useStore();
  const c = activeTimetable?.cells[at.key];
  const { sectionId, day, period } = parseCellKey(at.key);
  const section = maps.sections.get(sectionId);
  const subject = c?.subjectId ? maps.subjects.get(c.subjectId) : undefined;
  const teacher = c?.teacherId ? maps.teachers.get(c.teacherId) : undefined;
  const room = c?.roomId ? maps.rooms.get(c.roomId) : undefined;
  const time = activeTimetable?.config.grid.periods.find((p) => p.n === period);
  const live = week?.(sectionId, day, period);

  const right = at.x + at.w + 8;
  const left = right + CARD_W < window.innerWidth - 8 ? right : Math.max(8, at.x - CARD_W - 8);
  const top = Math.max(8, Math.min(at.y, window.innerHeight - 300));

  const showList = () => {
    if (!live?.register) return;
    openRegisterNext({ registerId: live.register.id });
    onClose();
    setRoute("records");
  };

  return (
    <div className="cell-card" role="dialog" aria-label={`${section?.name ?? sectionId}, ${day} period ${period}`}
         style={{ left, top, width: CARD_W }} {...hold}>
      <div className="cc-head">
        <b>{subject ? subject.name : "Free period"}</b>
        {subject?.kind === "lab" && <span className="pill lab">Lab</span>}
        <button type="button" className="cc-close" onClick={onClose} aria-label="Close">×</button>
      </div>
      <div className="cc-sub">{[subject?.code, section?.name ?? sectionId].filter(Boolean).join(" · ")}</div>
      <dl className="cc-rows">
        <dt>When</dt><dd className="tnum">{day}, period {period}{time && <> · <span className="cc-nw">{time.start}–{time.end}</span></>}</dd>
        {subject && <><dt>Teacher</dt><dd>{teacher?.name ?? "Not given yet"}</dd></>}
        {subject && <><dt>Room</dt><dd>{room?.name ?? "Not given yet"}</dd></>}
      </dl>
      {live && subject && (
        <div className="cc-week">
          <div className="cc-week-head">
            <span>This week · {shortDate(live.date, day)}</span>
            {live.strength !== undefined && <span className="tnum">Strength {live.strength}</span>}
          </div>
          {live.cover && <p className="cc-cover"><span className="pill warn">Cover</span> {live.cover.coverName} for {live.cover.absentName}</p>}
          <p className={`cc-reg${live.register ? " has" : ""}`}>
            <span className="tnum">{registerLine(live)}</span>
            {live.register && live.register.teacherName !== teacher?.name && <span className="cc-took">taken by {live.register.teacherName}</span>}
          </p>
          {live.register && <button className="btn sm" onClick={showList}>Show list</button>}
        </div>
      )}
    </div>
  );
}
