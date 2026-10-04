import { useState } from "react";
import { useStore } from "../../store/store";
import { Icon } from "../../ui/Icon";
import { cellKey, slotExists, type Period } from "../../domain/types";
import { GenerateModal } from "../timetables/GenerateModal";

/**
 * One line under the grid. Every item is nowrap and never shrinks — the scope
 * label is the only thing allowed to give way, because it is the only thing that
 * still reads when it is cut short.
 */
export function StatusBar() {
  const {
    snap, maps, activeTimetable, violations, zoom, setZoom, selection, editable,
    undo, redo, canUndo, canRedo, viewMode, focusSectionId, focusTeacherId,
  } = useStore();
  const [showResult, setShowResult] = useState(false);
  if (!snap || !activeTimetable) return null;

  const hard = violations.filter((v) => v.severity === "hard").length;
  const soft = violations.length - hard;

  // Only slots that exist count, so a class with a shorter day is not "unfilled".
  const { grid } = activeTimetable.config;
  let total = 0;
  let filled = 0;
  for (const s of snap.sections)
    for (const d of grid.days)
      for (const p of grid.periods) {
        if (!slotExists(grid, s.year, d, p.n)) continue;
        total += 1;
        if (activeTimetable.cells[cellKey(s.id, d, p.n as Period)]?.subjectId) filled += 1;
      }

  const scope =
    viewMode === "wall"
      ? `Wall · ${snap.sections.length} sections`
      : viewMode === "section"
      ? maps.sections.get(focusSectionId ?? snap.sections[0]?.id ?? "")?.name ?? "—"
      : maps.teachers.get(focusTeacherId ?? snap.teachers[0]?.id ?? "")?.name ?? "—";

  return (
    <div className="statusbar">
      {editable && (
        <div className="sb-undo">
          <button className="icon-btn sm" disabled={!canUndo} onClick={undo}
                  title="Undo  ⌘Z" aria-label="Undo"><Icon name="undo" size={15} /></button>
          <button className="icon-btn sm" disabled={!canRedo} onClick={redo}
                  title="Redo  ⇧⌘Z" aria-label="Redo"><Icon name="redo" size={15} /></button>
        </div>
      )}
      <span className="sb-scope">{scope}</span>
      <span className="sb-rule sb-opt-scope" />
      <span className={`sb-stat dot ${hard ? "bad" : "ok"}`}>{hard} hard</span>
      <span className={`sb-stat dot ${soft ? "warn" : "mute"}`}>{soft} soft</span>
      <span className="sb-rule sb-opt-fill" />
      <span className="sb-stat sb-opt-fill">{filled} of {total} filled</span>
      {activeTimetable.lastGeneration && (
        <button className="sb-gen" onClick={() => setShowResult(true)}>Last generated</button>
      )}
      {selection.length > 0 && (
        <>
          <span className="sb-rule" />
          <span className="sb-stat">{selection.length} selected</span>
        </>
      )}
      {!editable && <span className="pill gold">Read only</span>}

      <div className="sb-zoom">
        <span className="eyebrow">Zoom</span>
        <input type="range" min={0} max={100} value={zoom} aria-label="Zoom"
               onChange={(e) => setZoom(Number(e.target.value))} />
        <span className="sb-stat val">{Math.round(70 + zoom * 0.9)}%</span>
      </div>

      {showResult && (
        <GenerateModal timetable={activeTimetable} resultOnly onClose={() => setShowResult(false)} />
      )}
    </div>
  );
}
