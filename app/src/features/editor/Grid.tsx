import { useMemo } from "react";
import { useStore } from "../../store/store";
import { cellKey, parseCellKey, slotExists, type Cell, type CellKey, type Day, type Period } from "../../domain/types";
import { CellCard, useCellCard, useWeekLive } from "./CellCard";

const SHORT: Record<Day, string> = {
  Monday: "Mon", Tuesday: "Tue", Wednesday: "Wed",
  Thursday: "Thu", Friday: "Fri", Saturday: "Sat",
};

export function Grid() {
  const {
    snap, maps, activeTimetable, viewMode, focusSectionId, focusTeacherId,
    selection, setSelection, overlays, highlight, violationsByCell, zoom, serverKeys,
  } = useStore();
  // How each class went this week, on the published timetable, for those who may read attendance records.
  const week = useWeekLive(!!serverKeys?.includes("attendance.records") && activeTimetable?.status === "published");
  const card = useCellCard();

  const style = useMemo(() => ({
    "--colw": `${74 + zoom * 0.9}px`,
    "--rowh": `${40 + zoom * 0.42}px`,
    "--fs": `${9.4 + zoom * 0.038}px`,
  } as React.CSSProperties), [zoom]);

  if (!snap || !activeTimetable) return null;
  const cardEl = card.open && <CellCard at={card.open} week={week} onClose={card.close} hold={card.cardProps} />;

  // Days, periods and times belong to the timetable, so a longer or shorter day needs no code change.
  const grid = activeTimetable.config.grid;
  const { days, periods } = grid;
  const lastPeriod = periods[periods.length - 1]?.n;

  const dimming = !!(highlight.teacherId || highlight.roomId || highlight.subjectId || highlight.labsOnly);
  const classes = [
    "tt",
    ...[...overlays].map((o) => `ov-${o}`),
    dimming ? "dimming" : "",
  ].join(" ");

  const matches = (c: Cell | undefined) => {
    if (!c?.subjectId) return false;
    if (highlight.teacherId && c.teacherId !== highlight.teacherId) return false;
    if (highlight.roomId && c.roomId !== highlight.roomId) return false;
    if (highlight.subjectId && c.subjectId !== highlight.subjectId) return false;
    if (highlight.labsOnly && maps.subjects.get(c.subjectId)?.kind !== "lab") return false;
    return true;
  };

  const renderCell = (key: CellKey, dayEnd: boolean) => {
    const c = activeTimetable.cells[key];
    const subject = c?.subjectId ? maps.subjects.get(c.subjectId) : undefined;
    const vs = violationsByCell.get(key) ?? [];
    const at = parseCellKey(key);
    const cover = c?.subjectId ? week?.(at.sectionId, at.day, at.period)?.cover : undefined;
    const cls = [
      "cell",
      dayEnd ? "day-end" : "",
      !c?.subjectId ? "empty" : "",
      subject?.kind === "lab" ? "lab" : "",
      c?.locked ? "locked" : "",
      selection.includes(key) ? "sel" : "",
      vs.some((v) => v.severity === "hard") ? "bad" : vs.length ? "warn" : "",
      vs.some((v) => v.special) ? "special" : "",
      dimming && matches(c) ? "hit" : "",
      cover ? "covered" : "",
    ].filter(Boolean).join(" ");

    const code = subject?.code ?? "";
    const who = c?.teacherId ? maps.teachers.get(c.teacherId)?.name ?? "" : "";
    const where = c?.roomId ? maps.rooms.get(c.roomId)?.name ?? "" : "";

    return (
      <div
        key={key}
        className={cls}
        aria-label={subject ? `${subject.name}${who ? `, ${who}` : ""}${where ? `, ${where}` : ""}${cover ? `, covered by ${cover.coverName}` : ""}` : "Free"}
        {...card.cellProps(key)}
        onClick={(e) =>
          setSelection(e.shiftKey ? (selection.includes(key) ? selection.filter((k) => k !== key) : [...selection, key]) : [key])
        }
      >
        {code ? (
          <>
            <span className="code">{code}</span>
            <span className="who">{who || "unassigned"}</span>
            <span className="where">{where}</span>
            {cover && <span className="cover-tag" title={`${cover.coverName} for ${cover.absentName}`}>Cover</span>}
          </>
        ) : (
          <span className="code">FREE</span>
        )}
      </div>
    );
  };

  /** A period this class does not have: drawn so the columns stay aligned, never selectable. */
  const voidCell = (key: string, dayEnd: boolean, whose: string) => (
    <div key={key} className={`cell void${dayEnd ? " day-end" : ""}`} title={`Not in ${whose}'s day`} aria-hidden="true" />
  );

  // ------------------------------------------------------------ wall view
  if (viewMode === "wall") {
    return (
      <>
      <div className={classes} style={{ ...style, gridTemplateColumns: `var(--lblw) repeat(${days.length * periods.length}, var(--colw))`,
                 gridTemplateRows: `26px 26px repeat(${snap.sections.length}, var(--rowh))` }}>
        <div className="hd corner">Section</div>
        {days.map((d) => (
          <div key={d} className="hd day" style={{ gridColumn: `span ${periods.length}` }}>{SHORT[d]}</div>
        ))}
        <div className="hd corner sub" />
        {days.map((d) => periods.map((p) => <div key={`${d}${p.n}`} className="hd per">P{p.n}</div>))}
        {snap.sections.map((s) => (
          <Row key={s.id}>
            <div className="lbl">
              <b>{s.name}</b>
              <span>{s.program}</span>
            </div>
            {days.map((d) => periods.map((p) => {
              const key = cellKey(s.id, d, p.n as Period);
              const dayEnd = p.n === lastPeriod;
              return slotExists(grid, s.year, d, p.n) ? renderCell(key, dayEnd) : voidCell(key, dayEnd, s.name);
            }))}
          </Row>
        ))}
      </div>
      {cardEl}
      </>
    );
  }

  const byPeriod = { gridTemplateColumns: `var(--lblw) repeat(${days.length}, var(--colw))`,
    gridTemplateRows: `26px repeat(${periods.length}, var(--rowh))` };

  // --------------------------------------------------------- section view
  if (viewMode === "section") {
    const sid = focusSectionId ?? snap.sections[0]?.id;
    const section = maps.sections.get(sid);
    return (
      <>
      <div className={classes} style={{ ...style, "--colw": "230px", "--rowh": "88px", "--lblw": "160px", ...byPeriod } as React.CSSProperties}>
        <div className="hd corner">Period</div>
        {days.map((d) => <div key={d} className="hd day">{d}</div>)}
        {periods.map((p) => (
          <Row key={p.n}>
            <div className="lbl">
              <b>Period {p.n}</b>
              <span>{p.start}</span>
            </div>
            {days.map((d) => {
              const key = cellKey(sid, d, p.n as Period);
              return section && slotExists(grid, section.year, d, p.n)
                ? renderCell(key, false)
                : voidCell(key, false, section?.name ?? "this class");
            })}
          </Row>
        ))}
      </div>
      {cardEl}
      </>
    );
  }

  // --------------------------------------------------------- teacher view
  const tid = focusTeacherId ?? snap.teachers[0]?.id;
  const bySlot = new Map<string, { section: string; code: string; room: string }>();
  for (const [k, c] of Object.entries(activeTimetable.cells)) {
    if (c.teacherId !== tid || !c.subjectId) continue;
    const [sectionId, day, period] = k.split("|");
    bySlot.set(`${day}|${period}`, {
      section: maps.sections.get(sectionId)?.name ?? sectionId,
      code: maps.subjects.get(c.subjectId)?.code ?? "",
      room: c.roomId ? maps.rooms.get(c.roomId)?.name ?? "" : "",
    });
  }
  return (
    <div className={classes} style={{ ...style, "--colw": "210px", "--rowh": "80px", "--lblw": "160px", ...byPeriod } as React.CSSProperties}>
      <div className="hd corner">Period</div>
      {days.map((d) => <div key={d} className="hd day">{d}</div>)}
      {periods.map((p) => (
        <Row key={p.n}>
          <div className="lbl">
            <b>Period {p.n}</b>
            <span>{p.start}</span>
          </div>
          {days.map((d) => {
            if (!snap.sections.some((s) => slotExists(grid, s.year, d, p.n))) {
              return <div key={d} className="cell void" title="No class has this period" aria-hidden="true" />;
            }
            const hit = bySlot.get(`${d}|${p.n}`);
            return (
              <div key={d} className={`cell ${hit ? "" : "empty"}`}>
                {hit ? (
                  <>
                    <span className="code">{hit.code}</span>
                    <span className="who">{hit.section}</span>
                    <span className="where">{hit.room}</span>
                  </>
                ) : <span className="code">FREE</span>}
              </div>
            );
          })}
        </Row>
      ))}
    </div>
  );
}

/** CSS grid wants a flat child list; this keeps rows readable in JSX. */
function Row({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

export { SHORT as DAY_SHORT };
export type { Day, Period };
