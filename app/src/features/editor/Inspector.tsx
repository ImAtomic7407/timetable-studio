import { useMemo } from "react";
import { useStore, type Overlay } from "../../store/store";
import { parseCellKey, isFixedSlot } from "../../domain/types";
import { Icon, type IconName } from "../../ui/Icon";

export type PanelTab = "view" | "slot" | "find" | "rules";

const TABS: { id: PanelTab; icon: IconName; label: string }[] = [
  { id: "view", icon: "grid", label: "View" },
  { id: "slot", icon: "tune", label: "Slot" },
  { id: "find", icon: "search", label: "Find" },
  { id: "rules", icon: "alert", label: "Rules" },
];

const LAYOUTS: { id: "wall" | "section" | "teacher"; icon: IconName; label: string; hint: string }[] = [
  { id: "wall", icon: "grid", label: "Wall", hint: "Every section, the whole week" },
  { id: "section", icon: "sections", label: "Section", hint: "One section, days across" },
  { id: "teacher", icon: "people", label: "Teacher", hint: "One teacher's week" },
];

const OVERLAYS: { id: Overlay; label: string; colour: string }[] = [
  { id: "conflicts", label: "Rule conflicts", colour: "var(--danger)" },
  { id: "labs", label: "Lab sessions", colour: "var(--info)" },
  { id: "free", label: "Free periods", colour: "var(--mute)" },
  { id: "rooms", label: "Room names", colour: "var(--brand-text)" },
  { id: "locked", label: "Locked slots", colour: "var(--brand)" },
];

export function Inspector({ tab, setTab, open, setOpen }: {
  tab: PanelTab; setTab: (t: PanelTab) => void;
  open: boolean; setOpen: (v: boolean) => void;
}) {
  const {
    snap, maps, activeTimetable, selection, updateCell, updateMany, clearCells,
    violationsByCell, violations, highlight, setHighlight, editable, setSelection,
    viewMode, setViewMode, focusSectionId, setFocusSectionId, focusTeacherId, setFocusTeacherId,
    overlays, setOverlays, permitted,
  } = useStore();

  /**
   * Slot editing is the only tool that writes. A role that cannot edit the grid
   * never sees the tab at all, rather than seeing one full of dead controls.
   */
  const canEdit = permitted("grid.edit");
  const tabs = TABS.filter((t) => t.id !== "slot" || canEdit);
  const shownTab: PanelTab = tabs.some((t) => t.id === tab) ? tab : "view";

  const hits = useMemo(() => {
    if (!activeTimetable || !snap) return 0;
    const on = highlight.teacherId || highlight.roomId || highlight.subjectId || highlight.labsOnly;
    if (!on) return 0;
    return Object.values(activeTimetable.cells).filter((c) => {
      if (!c.subjectId) return false;
      if (highlight.teacherId && c.teacherId !== highlight.teacherId) return false;
      if (highlight.roomId && c.roomId !== highlight.roomId) return false;
      if (highlight.subjectId && c.subjectId !== highlight.subjectId) return false;
      if (highlight.labsOnly && maps.subjects.get(c.subjectId)?.kind !== "lab") return false;
      return true;
    }).length;
  }, [activeTimetable, snap, highlight, maps]);

  if (!snap || !activeTimetable) return null;

  const key = selection[0];
  const cell = key ? activeTimetable.cells[key] : undefined;
  const loc = key ? parseCellKey(key) : null;
  const section = loc ? maps.sections.get(loc.sectionId) : undefined;
  const subject = cell?.subjectId ? maps.subjects.get(cell.subjectId) : undefined;

  // This class's own subjects come first; anything else is a deliberate reach.
  const batch = section ? snap.batchSubjects.filter((b) => b.sectionId === section.id) : [];
  const ownIds = new Set(batch.map((b) => b.subjectId));
  const ownSubjects = snap.subjects.filter((s) => ownIds.has(s.id));
  const otherSubjects = snap.subjects.filter((s) => !ownIds.has(s.id));
  // The teacher this class's plan names, then anyone listed for the subject, then everyone else.
  const plannedTeacherId = batch.find((b) => b.subjectId === subject?.id)?.teacherId ?? null;
  const rank = (id: string) => (id === plannedTeacherId ? 0 : subject?.eligibleTeacherIds.includes(id) ? 1 : 2);
  const teacherOptions = [...snap.teachers].sort((a, b) => rank(a.id) - rank(b.id));
  // A lab subject lists the labs first.
  const roomOptions = subject?.kind === "lab"
    ? [...snap.rooms.filter((r) => r.kind === "lab"), ...snap.rooms.filter((r) => r.kind !== "lab")]
    : snap.rooms;

  /**
   * Some slots the college decided itself — Foundation & Mentoring and the
   * Activity gathering on Saturday. Nobody edits those here, so the fields are
   * shown filled in and closed rather than removed.
   */
  const fixed = !!loc && isFixedSlot(activeTimetable.config, loc.sectionId, loc.day, loc.period);
  const slotEditable = editable && !fixed;

  const cellViolations = key ? violationsByCell.get(key) ?? [] : [];
  const hard = violations.filter((v) => v.severity === "hard").length;
  const special = violations.filter((v) => v.special).length;
  // Breaks of special rules come first, so they are never below the fold.
  const specialFirst = special ? [...violations].sort((a, b) => Number(!!b.special) - Number(!!a.special)) : violations;
  const meta = TABS.find((t) => t.id === shownTab)!;

  const toggleOverlay = (id: Overlay) => {
    const next = new Set(overlays);
    next.has(id) ? next.delete(id) : next.add(id);
    setOverlays(next);
  };
  const pick = (t: PanelTab) => { setTab(t); setOpen(true); };
  const filtering = !!(highlight.teacherId || highlight.roomId || highlight.subjectId || highlight.labsOnly);

  return (
    <aside className="inspect">
      {open && (
        <div className="inspect-panel">
          <header className="inspect-head">
            <h3>{meta.label}</h3>
          </header>

          <div className="inspect-body scroll">
            {/* ------------------------------------------------------- view */}
            {shownTab === "view" && (
              <>
                <div className="ctl">
                  <span className="ctl-label">Layout</span>
                  <div className="opts">
                    {LAYOUTS.map((l) => (
                      <button key={l.id} className="opt" aria-pressed={viewMode === l.id}
                              onClick={() => setViewMode(l.id)}>
                        <span className="opt-ico"><Icon name={l.icon} size={15} /></span>
                        <span className="opt-text"><b>{l.label}</b><i>{l.hint}</i></span>
                      </button>
                    ))}
                  </div>
                </div>

                {viewMode !== "wall" && (
                  <label className="field">
                    <span>Showing</span>
                    {viewMode === "section" ? (
                      <select value={focusSectionId ?? snap.sections[0]?.id ?? ""}
                              onChange={(e) => setFocusSectionId(e.target.value)}>
                        {snap.sections.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                      </select>
                    ) : (
                      <select value={focusTeacherId ?? snap.teachers[0]?.id ?? ""}
                              onChange={(e) => setFocusTeacherId(e.target.value)}>
                        {snap.teachers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                      </select>
                    )}
                  </label>
                )}

                <div className="ctl">
                  <span className="ctl-label">Overlays</span>
                  <div className="togs">
                    {OVERLAYS.map((o) => (
                      <button key={o.id} className="tog" aria-pressed={overlays.has(o.id)}
                              style={{ "--sw": o.colour } as React.CSSProperties}
                              onClick={() => toggleOverlay(o.id)}>
                        <span className="tog-swatch" />
                        <span className="tog-name">{o.label}</span>
                        <span className="tog-track"><i /></span>
                      </button>
                    ))}
                  </div>
                  <p className="ctl-hint">Overlays only tint the grid — they never move or hide a slot.</p>
                </div>
              </>
            )}

            {/* ------------------------------------------------------- slot */}
            {shownTab === "slot" && (
              !key || !loc ? (
                <div className="empty">
                  <b>Nothing selected</b>
                  Click a slot in the grid. Shift-click to add more.
                </div>
              ) : (
                <>
                  <div className="eyebrow">{section?.name}</div>
                  <h2 style={{ font: "600 20px/1.2 var(--display)", margin: "6px 0 2px" }}>
                    {subject?.name ?? "Free period"}
                  </h2>
                  <p className="muted mono" style={{ margin: "0 0 18px", fontSize: 12 }}>
                    {loc.day} · Period {loc.period}
                    {selection.length > 1 && ` · +${selection.length - 1} more selected`}
                  </p>

                  {fixed && (
                    <p className="note" style={{ marginTop: 0 }}>
                      The college set this period for the whole year, so it stays where it is.
                      {subject?.id === "ACT"
                        ? " The whole first year sits it together in the hall, with no teacher, and college ends after it."
                        : " It is taken by the class's own guide teacher."}
                    </p>
                  )}

                  <label className="field">
                    <span>Subject</span>
                    <select value={cell?.subjectId ?? ""} disabled={!slotEditable}
                            onChange={(e) => updateCell(key, { subjectId: e.target.value || null }, "Changed subject")}>
                      <option value="">— Free period —</option>
                      {ownSubjects.length > 0 && (
                        <optgroup label={`${section?.name ?? "This class"}'s subjects`}>
                          {ownSubjects.map((s) => (
                            <option key={s.id} value={s.id}>{s.name}{s.kind === "lab" ? " (lab)" : ""}</option>
                          ))}
                        </optgroup>
                      )}
                      <optgroup label="Other subjects…">
                        {otherSubjects.map((s) => (
                          <option key={s.id} value={s.id}>{s.name}{s.kind === "lab" ? " (lab)" : ""}</option>
                        ))}
                      </optgroup>
                    </select>
                  </label>

                  <label className="field">
                    <span>Teacher</span>
                    <select value={cell?.teacherId ?? ""} disabled={!slotEditable}
                            onChange={(e) => updateCell(key, { teacherId: e.target.value || null }, "Changed teacher")}>
                      <option value="">— Unassigned —</option>
                      {teacherOptions.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                          {t.pool ? " — always available"
                            : t.id === plannedTeacherId ? " — planned for this class"
                            : subject && !subject.eligibleTeacherIds.includes(t.id) ? " — not listed for this subject" : ""}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="field">
                    <span>Room</span>
                    <select value={cell?.roomId ?? ""} disabled={!slotEditable}
                            onChange={(e) => updateCell(key, { roomId: e.target.value || null }, "Changed room")}>
                      <option value="">— No room —</option>
                      {roomOptions.map((r) => (
                        <option key={r.id} value={r.id}>{r.name}{r.kind === "lab" ? " (lab)" : r.shared ? " (shared)" : ""}</option>
                      ))}
                    </select>
                  </label>

                  <label className="check">
                    <input type="checkbox" checked={!!cell?.locked} disabled={!slotEditable}
                           onChange={(e) => updateCell(key, { locked: e.target.checked }, "Lock changed")} />
                    Lock this slot against edits and the generator
                  </label>

                  <label className="field" style={{ marginTop: 14 }}>
                    <span>Note</span>
                    <textarea value={cell?.note ?? ""} disabled={!slotEditable}
                              onChange={(e) => updateCell(key, { note: e.target.value }, "Edited note")} />
                  </label>

                  {cellViolations.length > 0 && (
                    <div style={{ marginTop: 4 }}>
                      <span className="ctl-label">What the rules say</span>
                      {cellViolations.map((v, i) => (
                        <p key={i} className={`note ${v.special ? "special" : v.severity === "hard" ? "bad" : "warn"}`}>
                          {v.special && <b>Special rule · </b>}{v.message}
                        </p>
                      ))}
                    </div>
                  )}

                  <div style={{ display: "flex", gap: 8, marginTop: 18 }}>
                    <button className="btn sm" disabled={!slotEditable} onClick={() => clearCells(selection)}>
                      Clear {selection.length > 1 ? `${selection.length} slots` : "slot"}
                    </button>
                    {selection.length > 1 && cell && (
                      <button className="btn sm" disabled={!slotEditable}
                              onClick={() => updateMany(selection, { subjectId: cell.subjectId, teacherId: cell.teacherId, roomId: cell.roomId }, "Filled selection")}>
                        Apply to all {selection.length}
                      </button>
                    )}
                  </div>
                </>
              )
            )}

            {/* ------------------------------------------------------- find */}
            {shownTab === "find" && (
              <>
                <label className="field">
                  <span>Teacher</span>
                  <select value={highlight.teacherId ?? ""}
                          onChange={(e) => setHighlight({ ...highlight, teacherId: e.target.value || undefined })}>
                    <option value="">Any teacher</option>
                    {snap.teachers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </select>
                </label>
                <label className="field">
                  <span>Subject</span>
                  <select value={highlight.subjectId ?? ""}
                          onChange={(e) => setHighlight({ ...highlight, subjectId: e.target.value || undefined })}>
                    <option value="">Any subject</option>
                    {snap.subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </label>
                <label className="field">
                  <span>Room</span>
                  <select value={highlight.roomId ?? ""}
                          onChange={(e) => setHighlight({ ...highlight, roomId: e.target.value || undefined })}>
                    <option value="">Any room</option>
                    {snap.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                  </select>
                </label>
                <label className="check">
                  <input type="checkbox" checked={!!highlight.labsOnly}
                         onChange={(e) => setHighlight({ ...highlight, labsOnly: e.target.checked || undefined })} />
                  Lab sessions only
                </label>

                <div className={`readout ${filtering ? "on" : ""}`}>
                  <b className="mono">{filtering ? hits : "—"}</b>
                  <span>{filtering
                    ? `slot${hits === 1 ? "" : "s"} lit. Everything else is dimmed, not hidden.`
                    : "Choose a teacher, subject or room to light it up across the grid."}</span>
                </div>

                <button className="btn sm" style={{ marginTop: 14 }} disabled={!filtering}
                        onClick={() => setHighlight({})}>
                  Clear highlight
                </button>
              </>
            )}

            {/* ------------------------------------------------------ rules */}
            {shownTab === "rules" && (
              violations.length === 0 ? (
                <div className="empty"><b>Clean</b>Every enabled rule is satisfied.</div>
              ) : (
                <>
                  <div className="readout on" style={{ marginTop: 0, marginBottom: 16 }}>
                    <b className="mono" style={{ color: hard ? "var(--danger)" : "var(--warn)" }}>{violations.length}</b>
                    <span>{hard} hard, {violations.length - hard} soft{special ? `, ${special} on special rules` : ""}. Click one to jump to the slot.</span>
                  </div>
                  {specialFirst.slice(0, 120).map((v, i) => (
                    <button key={i} className={`vio ${v.special ? "special" : v.severity === "hard" ? "bad" : "warn"}`}
                      onClick={() => {
                        setSelection(v.cellKeys.slice(0, 1));
                        const { sectionId } = parseCellKey(v.cellKeys[0]);
                        setFocusSectionId(sectionId);
                        setViewMode("wall");
                        setTab("slot");
                      }}>
                      <b>{v.special ? `Special rule · ${v.ruleName}` : v.ruleName}</b>
                      {v.message}
                    </button>
                  ))}
                  {violations.length > 120 && <p className="muted">…and {violations.length - 120} more.</p>}
                </>
              )
            )}
          </div>
        </div>
      )}

      <nav className="inspect-rail" aria-label="Editor tools">
        {tabs.map((t) => (
          <button key={t.id} className="rail-btn" title={`${t.label}${t.id === "find" ? "  (F)" : ""}`}
                  aria-pressed={open && shownTab === t.id} aria-label={t.label}
                  onClick={() => (open && shownTab === t.id ? setOpen(false) : pick(t.id))}>
            <Icon name={t.icon} size={17} />
            {t.id === "rules" && violations.length > 0 && (
              <span className={`rail-dot ${special ? "special" : hard ? "bad" : "warn"}`} />
            )}
            {t.id === "find" && filtering && <span className="rail-dot gold" />}
          </button>
        ))}
        <span className="rail-sep" />
        <button className="rail-btn" onClick={() => setOpen(!open)} aria-label="Toggle the panel"
                title={open ? "Collapse the panel  ]" : "Open the panel  ]"}>
          <Icon name={open ? "expand" : "collapse"} size={17} />
        </button>
      </nav>
    </aside>
  );
}
