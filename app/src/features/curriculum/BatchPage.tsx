import { useEffect, useState } from "react";
import { useStore } from "../../store/store";
import { slotExists, type BatchSubject, type Section } from "../../domain/types";
import { PageName } from "../../shell/PageName";

/** How long a typed weekly count waits for the next keystroke before it is saved. */
const COUNT_SAVE_DELAY_MS = 400;

const groupOf = (s: Section) => `${s.program} · year ${s.year}`;

/**
 * Per-class subjects — each class's own count, teacher and room for a subject.
 * Everything here is about ONE section: how many periods each of its subjects
 * gets, who teaches it for this batch, where, and which periods to aim at or avoid.
 */
export function BatchPage() {
  const {
    snap, maps, activeTimetable, focusSectionId, setFocusSectionId, saveEntity, permitted, setupEditable,
  } = useStore();
  const [adding, setAdding] = useState("");
  if (!snap) return null;

  const sectionId = focusSectionId ?? snap.sections[0]?.id;
  const section = maps.sections.get(sectionId);
  const mayEdit = permitted("curriculum.manage");
  // A reader sees the plan as text; controls appear only for someone who can use them now.
  const canEdit = mayEdit && setupEditable;
  const rows = snap.batchSubjects.filter((b) => b.sectionId === sectionId);
  const grid = activeTimetable?.config.grid;

  /** Load is derived from the plan, never typed: every period a teacher is given, in every class. */
  const load = new Map<string, number>();
  for (const b of snap.batchSubjects) {
    if (b.teacherId) load.set(b.teacherId, (load.get(b.teacherId) ?? 0) + b.weeklyCount);
  }

  const periodsOfDay = grid && section
    ? grid.periods.map((p) => p.n).filter((n) => grid.days.some((d) => slotExists(grid, section.year, d, n)))
    : [];
  const slots = grid && section
    ? grid.days.reduce((sum, d) => sum + grid.periods.filter((p) => slotExists(grid, section.year, d, p.n)).length, 0)
    : 0;
  const planned = rows.reduce((sum, b) => sum + b.weeklyCount, 0);
  const free = slots - planned;

  const scheduled = (subjectId: string) =>
    Object.entries(activeTimetable?.cells ?? {})
      .filter(([k, c]) => k.startsWith(`${sectionId}|`) && c.subjectId === subjectId).length;

  const patch = (subjectId: string, p: Partial<BatchSubject>) =>
    saveEntity("batchSubjects",
      snap.batchSubjects.map((b) => (b.sectionId === sectionId && b.subjectId === subjectId ? { ...b, ...p } : b)),
      "curriculum.batch", `Adjusted ${maps.subjects.get(subjectId)?.name} for ${section?.name}`);

  const togglePeriod = (b: BatchSubject, list: "preferredPeriods" | "avoidPeriods", p: number) => {
    const cur = b[list];
    patch(b.subjectId, { [list]: cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p] } as Partial<BatchSubject>);
  };

  const addSubject = (subjectId: string) => {
    if (!subjectId) return;
    saveEntity("batchSubjects", [...snap.batchSubjects, {
      sectionId, subjectId, weeklyCount: maps.subjects.get(subjectId)?.weeklyCount ?? 3,
      teacherId: null, roomId: null, preferredPeriods: [], avoidPeriods: [],
      requiresConsecutive: false, combinedWithSectionId: null, note: "",
    }], "curriculum.batch", `Added ${maps.subjects.get(subjectId)?.name} to ${section?.name}`);
    setAdding("");
  };

  const remove = (subjectId: string) =>
    saveEntity("batchSubjects",
      snap.batchSubjects.filter((b) => !(b.sectionId === sectionId && b.subjectId === subjectId)),
      "curriculum.batch", `Removed ${maps.subjects.get(subjectId)?.name} from ${section?.name}`);

  const groups = [...new Set(snap.sections.map(groupOf))];
  const csTeachers = snap.teachers.filter((t) => !t.pool);
  const otherTeachers = snap.teachers.filter((t) => t.pool);
  const periodsText = (ps: number[]) => (ps.length ? [...ps].sort((a, b) => a - b).map((p) => `P${p}`).join(", ") : "—");

  return (
    <div className="page scroll">
      <PageName route="batch" />
      <p className="lede">
        Each class, subject by subject. The weekly count, the teacher and the room set here are what generating
        aims for; <em>Scheduled now</em> is what the open timetable actually has.
      </p>

      {mayEdit && !setupEditable && activeTimetable && (
        <p className="sealed">“{activeTimetable.name}” is {activeTimetable.status}, so its setup is sealed — open a draft to change it.</p>
      )}

      <div className="row" style={{ maxWidth: 720, alignItems: "flex-end", gap: 16 }}>
        <label className="field"><span>Section</span>
          <select value={sectionId} onChange={(e) => setFocusSectionId(e.target.value)}>
            {groups.map((g) => (
              <optgroup key={g} label={g}>
                {snap.sections.filter((s) => groupOf(s) === g)
                  .map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
        {canEdit && (
          <label className="field"><span>Add a subject to this batch</span>
            <select value={adding} onChange={(e) => addSubject(e.target.value)}>
              <option value="">Choose…</option>
              {snap.subjects
                .filter((s) => !rows.some((b) => b.subjectId === s.id))
                .map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
        )}
      </div>

      <div className="section-head" style={{ marginTop: 20 }}>
        <h2>{rows.length} subjects for {section?.name}</h2>
      </div>
      {grid && section && (
        free >= 0 ? (
          <p className="batch-strip"><b>{planned}</b> of <b>{slots}</b> slots planned · <b>{free}</b> free</p>
        ) : (
          <p className="batch-strip over">
            <b>{planned}</b> of <b>{slots}</b> slots planned — {-free} more than {section.name}'s week holds.
            Lower a weekly count or take a subject off.
          </p>
        )
      )}

      <div className="table-wrap">
        <table className="data batch-table">
          <thead>
            <tr>
              <th>Subject</th><th>Per week</th><th>Scheduled now</th><th>Teacher</th><th>Room</th>
              <th>Prefer periods</th><th>Avoid periods</th><th>Combined with</th>{canEdit && <th />}
            </tr>
          </thead>
          <tbody>
            {rows.map((b) => {
              const sub = maps.subjects.get(b.subjectId);
              const isLab = sub?.kind === "lab";
              const got = scheduled(b.subjectId);
              const rooms = snap.rooms.filter((r) => (r.kind === "lab") === isLab);
              const teacher = b.teacherId ? maps.teachers.get(b.teacherId) : undefined;
              const loadLabel = (t: { id: string; name: string; maxPerWeek: number }) =>
                `${t.name} · ${load.get(t.id) ?? 0}/${t.maxPerWeek}`;
              return (
                <tr key={b.subjectId}>
                  <td className="name">
                    {sub?.name ?? b.subjectId}
                    {isLab && <span className="pill lab">lab</span>}
                    <span className="sub">{sub?.code}{sub?.credits ? ` · ${sub.credits} credits` : ""}</span>
                  </td>
                  <td>
                    {canEdit
                      ? <CountInput value={b.weeklyCount} label={`Periods a week of ${sub?.name ?? b.subjectId}`}
                                    onCommit={(n) => patch(b.subjectId, { weeklyCount: n })} />
                      : <span className="mono">{b.weeklyCount}</span>}
                  </td>
                  <td className={`mono got ${got === b.weeklyCount ? "match" : "short"}`}>{got}</td>
                  <td>
                    {canEdit ? (
                      <select className="input" value={b.teacherId ?? ""} aria-label={`Teacher for ${sub?.name ?? b.subjectId}`}
                              onChange={(e) => patch(b.subjectId, { teacherId: e.target.value || null })}>
                        <option value="">Unassigned</option>
                        <optgroup label="Computer Science">
                          {csTeachers.map((t) => <option key={t.id} value={t.id}>{loadLabel(t)}</option>)}
                        </optgroup>
                        {otherTeachers.length > 0 && (
                          <optgroup label="Other departments">
                            {otherTeachers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                          </optgroup>
                        )}
                      </select>
                    ) : (
                      teacher ? (teacher.pool ? teacher.name : loadLabel(teacher)) : "Unassigned"
                    )}
                  </td>
                  <td>
                    {canEdit ? (
                      <select className="input" value={b.roomId ?? ""} aria-label={`Room for ${sub?.name ?? b.subjectId}`}
                              onChange={(e) => patch(b.subjectId, { roomId: e.target.value || null })}>
                        <option value="">{isLab ? "Any lab" : "Any room"}</option>
                        {rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                      </select>
                    ) : (
                      b.roomId ? maps.rooms.get(b.roomId)?.name ?? b.roomId : isLab ? "Any lab" : "Any room"
                    )}
                  </td>
                  {(["preferredPeriods", "avoidPeriods"] as const).map((list) => (
                    <td key={list}>
                      {canEdit ? (
                        <div className="chips">
                          {periodsOfDay.map((p) => (
                            <button key={p} className="chip" aria-pressed={b[list].includes(p)}
                                    onClick={() => togglePeriod(b, list, p)}>P{p}</button>
                          ))}
                        </div>
                      ) : <span className="mono">{periodsText(b[list])}</span>}
                    </td>
                  ))}
                  <td>
                    {canEdit ? (
                      <select className="input" value={b.combinedWithSectionId ?? ""} aria-label={`Combine ${sub?.name ?? b.subjectId} with`}
                              onChange={(e) => patch(b.subjectId, { combinedWithSectionId: e.target.value || null })}>
                        <option value="">—</option>
                        {snap.sections.filter((s) => s.id !== sectionId)
                          .map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                      </select>
                    ) : (
                      b.combinedWithSectionId ? maps.sections.get(b.combinedWithSectionId)?.name ?? "—" : "—"
                    )}
                  </td>
                  {canEdit && (
                    <td className="actions">
                      <button className="btn sm danger" onClick={() => remove(b.subjectId)}>Remove</button>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/**
 * The weekly count, saved a moment after typing stops rather than on every
 * keystroke, so clearing the box to type a new number never saves a blank.
 */
function CountInput({ value, label, onCommit }: { value: number; label: string; onCommit: (n: number) => void }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  useEffect(() => {
    const n = Number(draft);
    if (draft.trim() === "" || !Number.isInteger(n) || n < 0 || n === value) return;
    const timer = window.setTimeout(() => onCommit(n), COUNT_SAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [draft, value, onCommit]);
  return (
    <input className="input mono count" type="number" min={0} max={12} inputMode="numeric"
           aria-label={label} value={draft} onChange={(e) => setDraft(e.target.value)} />
  );
}
