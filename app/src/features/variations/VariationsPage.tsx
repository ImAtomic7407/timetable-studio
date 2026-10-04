import { useMemo, useState } from "react";
import { useStore } from "../../store/store";
import {
  cellKey, parseCellKey, slotExists, isFixedSlot, movableCells,
  type Cell, type CellKey, type Day, type VariationRequest, type VariationRipple,
} from "../../domain/types";
import type { VariationOption, VariationResult } from "../../data/domains/timetables/timetablePort";
import { PageName } from "../../shell/PageName";

/**
 * Rearranging one part of the week instead of generating the whole thing again.
 *
 * The person picks what may move — a class, a subject, a teacher, a day, or a
 * few periods they poke at by hand. The rest of the week is not nailed down but
 * priced: moving one of those periods counts heavily against an arrangement, so
 * only a handful ever shift, and only when there is no other way. How heavily
 * is the person's own choice. Taking an arrangement writes it as an ordinary
 * slot edit, which means Undo puts the week straight back and Redo brings it
 * forward again.
 */
export function VariationsPage() {
  const {
    activeTimetable, snap, maps, editable, permitted,
    askForVariations, applyChanges, undo, redo, canUndo, canRedo,
    setRoute, setFocusSectionId, setSelection, setViewMode,
  } = useStore();

  const [sectionId, setSectionId] = useState("");
  const [subjectId, setSubjectId] = useState("");
  const [teacherId, setTeacherId] = useState("");
  const [day, setDay] = useState("");
  const [keepClear, setKeepClear] = useState<CellKey[]>([]);
  const [ripple, setRipple] = useState<VariationRipple>("few");
  const [count, setCount] = useState(3);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<VariationResult | null>(null);
  // The week as it stood when the options were asked for. Taking an option
  // changes the live week, and the "now" column must keep showing what the
  // option was actually compared against.
  const [base, setBase] = useState<Record<CellKey, Cell> | null>(null);
  const [applied, setApplied] = useState<number | null>(null);

  const config = activeTimetable?.config;
  const cells = activeTimetable?.cells ?? {};

  const req = useMemo<VariationRequest>(() => ({
    scope: {
      sectionIds: sectionId ? [sectionId] : undefined,
      subjectIds: subjectId ? [subjectId] : undefined,
      teacherIds: teacherId ? [teacherId] : undefined,
      days: day ? [day as Day] : undefined,
    },
    keepClear: keepClear.map((k) => {
      const at = parseCellKey(k);
      return { sectionId: at.sectionId, day: at.day, period: at.period };
    }),
    ripple,
  }), [sectionId, subjectId, teacherId, day, keepClear, ripple]);

  // The same reckoning the server makes, done here so the count moves as the
  // person changes their mind rather than only after they ask.
  const movable = useMemo(
    () => (config ? movableCells(config, cells, req) : new Set<CellKey>()),
    [config, cells, req]
  );

  if (!activeTimetable || !config || !snap) {
    return (
      <div className="page scroll">
        <PageName route="variations" />
        <div className="panel empty"><b>No timetable open</b>Open one from Saved timetables first.</div>
      </div>
    );
  }

  const grid = config.grid;
  const section = sectionId ? maps.sections.get(sectionId) : null;
  const canApply = editable && permitted("grid.edit");

  const subjectName = (id: string | null | undefined) =>
    (id && maps.subjects.get(id)?.name) || "Free";
  /**
   * What a slot reads as in the comparison: the subject and its teacher, and the
   * room as well when that is the only thing the arrangement changes — two rows
   * reading the same would otherwise look like a move that did nothing.
   */
  const slotLabel = (cell: Cell | null | undefined, withRoom = false) => {
    const subject = subjectName(cell?.subjectId);
    const teacher = cell?.teacherId ? maps.teachers.get(cell.teacherId)?.name : null;
    const room = withRoom && cell?.roomId ? maps.rooms.get(cell.roomId)?.name : null;
    return [subject, teacher, room].filter(Boolean).join(" · ");
  };
  const where = (key: CellKey) => {
    const at = parseCellKey(key);
    return `${maps.sections.get(at.sectionId)?.name ?? at.sectionId} · ${at.day} P${at.period}`;
  };

  const toggleKeepClear = (key: CellKey) =>
    setKeepClear((list) => (list.includes(key) ? list.filter((k) => k !== key) : [...list, key]));

  const reset = () => {
    setSectionId(""); setSubjectId(""); setTeacherId(""); setDay("");
    setKeepClear([]); setResult(null); setApplied(null); setBase(null);
  };

  const ask = async () => {
    setBusy(true);
    setApplied(null);
    setBase(activeTimetable.cells);
    try {
      const res = await askForVariations({ ...req, count });
      setResult(res);
    } finally {
      setBusy(false);
    }
  };

  const take = async (opt: VariationOption, n: number) => {
    await applyChanges(opt.changes, `Rearranged ${opt.changedCount} periods`);
    setApplied(n);
  };

  const jump = (key: CellKey) => {
    const at = parseCellKey(key);
    setFocusSectionId(at.sectionId);
    setSelection([key]);
    setViewMode("wall");
    setRoute("editor");
  };

  return (
    <div className="page scroll">
      <PageName route="variations" />
      <p className="lede">
        Change one part of <strong>{activeTimetable.name}</strong> without touching the rest.
        Pick what is allowed to move; every other period stays exactly where it is.
      </p>

      <div className="section-head">
        <h2>1 · What may move</h2>
        <div className="rest">
          <span className={`pill ${movable.size === 0 ? "" : "gold"}`}>
            {movable.size} period{movable.size === 1 ? "" : "s"} can move
          </span>
          <button className="btn sm ghost" onClick={reset}>Start over</button>
        </div>
      </div>

      <div className="panel panel-pad">
        <div className="row">
          <label className="field">
            <span>Class</span>
            <select value={sectionId} onChange={(e) => { setSectionId(e.target.value); setKeepClear([]); }}>
              <option value="">Any class</option>
              {snap.sections.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Subject</span>
            <select value={subjectId} onChange={(e) => setSubjectId(e.target.value)}>
              <option value="">Any subject</option>
              {snap.subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Teacher</span>
            <select value={teacherId} onChange={(e) => setTeacherId(e.target.value)}>
              <option value="">Any teacher</option>
              {snap.teachers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Day</span>
            <select value={day} onChange={(e) => setDay(e.target.value)}>
              <option value="">Any day</option>
              {grid.days.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </label>
        </div>
        <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>
          Leave a box on “Any” to say it does not narrow anything. Choosing a class and a subject
          together means that subject in that class. Periods the college fixed, and periods you
          pinned by hand, never move.
        </p>
      </div>

      <div className="section-head">
        <h2>2 · Periods you do not want there</h2>
        <div className="rest">
          <span className="muted" style={{ fontSize: 12.5 }}>
            {keepClear.length === 0 ? "Nothing marked" : `${keepClear.length} marked to be emptied`}
          </span>
        </div>
      </div>

      {!section ? (
        <div className="panel empty">
          <b>Pick a class above</b>
          Its week appears here, and you can click any period you want moved out of that slot.
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Day</th>
                {grid.periods.map((p) => <th key={p.n}>P{p.n}</th>)}
              </tr>
            </thead>
            <tbody>
              {grid.days.map((d) => (
                <tr key={d}>
                  <td className="name">{d}</td>
                  {grid.periods.map((p) => {
                    const key = cellKey(section.id, d, p.n);
                    const exists = slotExists(grid, section.year, d, p.n);
                    const fixed = isFixedSlot(config, section.id, d, p.n);
                    const cell = cells[key];
                    const marked = keepClear.includes(key);
                    if (!exists) return <td key={p.n} className="muted">—</td>;
                    return (
                      <td key={p.n}>
                        <button
                          className={`chip ${marked ? "primary" : ""}`}
                          aria-pressed={marked}
                          disabled={fixed || !!cell?.locked}
                          title={
                            fixed ? "The college set this period for the whole year"
                              : cell?.locked ? "You pinned this period, so it stays"
                              : marked ? "Click to stop asking for this to be emptied"
                              : "Click to ask for this period to be emptied"
                          }
                          onClick={() => toggleKeepClear(key)}
                        >
                          {subjectName(cell?.subjectId)}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="section-head">
        <h2>3 · See the options</h2>
        <div className="rest">
          <label className="field" style={{ marginBottom: 0 }}>
            <span>Rest of the week</span>
            <select value={ripple} onChange={(e) => setRipple(e.target.value as VariationRipple)}>
              <option value="none">Do not touch it</option>
              <option value="few">A few periods may shift</option>
              <option value="open">Rearrange freely for the best week</option>
            </select>
          </label>
          <label className="field" style={{ marginBottom: 0 }}>
            <span>How many</span>
            <select value={count} onChange={(e) => setCount(Number(e.target.value))}>
              {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <button
            className="btn primary"
            disabled={busy || movable.size === 0}
            onClick={ask}
          >
            {busy ? "Working…" : "Show me other arrangements"}
          </button>
        </div>
      </div>

      <p className="muted" style={{ margin: "0 0 12px", fontSize: 12.5 }}>
        {ripple === "none"
          ? "Only the periods you chose may change. Strictest, but there may be no way to do it."
          : ripple === "few"
            ? "Your periods are rearranged first. A few others may shift if that is the only way — each one counts against the arrangement, so the options stay close to the week you know."
            : "The whole week is reconsidered, with staying put only a mild preference. Expect a better week and more movement."}
        {" Periods the college fixed, and periods you pinned by hand, never move."}
      </p>

      {movable.size === 0 && (
        <p className="note warn">
          Nothing can move yet. Choose a class, a subject, a teacher or a day above.
        </p>
      )}

      {result?.refusal && <p className="note bad">{result.refusal}</p>}

      {result && result.options.length === 0 && !result.refusal && (
        <div className="panel empty">
          <b>No other arrangement found</b>
          Everything that could move is already where the rules want it.
        </div>
      )}

      {result?.options.map((opt, n) => {
        const keys = Object.keys(opt.changes).sort();
        return (
          <div key={opt.seed} className="panel panel-pad" style={{ marginBottom: 14 }}>
            <div className="section-head" style={{ marginTop: 0 }}>
              <h2>Option {n + 1}</h2>
              <div className="rest">
                <span className="pill gold">{opt.changedCount} period{opt.changedCount === 1 ? "" : "s"} move</span>
                {opt.hardRulesBroken > 0 && (
                  <span className="pill">{opt.hardRulesBroken} hard rule{opt.hardRulesBroken === 1 ? "" : "s"} broken</span>
                )}
                {applied === n ? (
                  <span className="chip primary">In the timetable now</span>
                ) : (
                  <button
                    className="btn sm primary"
                    disabled={!canApply}
                    title={canApply ? "" : "This timetable is not open for editing"}
                    onClick={() => take(opt, n)}
                  >
                    Use this one
                  </button>
                )}
              </div>
            </div>
            <div className="table-wrap">
              <table className="data">
                <thead><tr><th>Where</th><th>Now</th><th>Would become</th><th /></tr></thead>
                <tbody>
                  {keys.map((key) => {
                    const before: Cell | undefined = (base ?? cells)[key];
                    const after: Cell = opt.changes[key];
                    const roomOnly = slotLabel(before) === slotLabel(after);
                    return (
                      <tr key={key}>
                        <td className="mono muted">{where(key)}</td>
                        <td className="muted">{slotLabel(before, roomOnly)}</td>
                        <td className="name" style={{ fontWeight: 400, color: "var(--ink)" }}>
                          {slotLabel(after, roomOnly)}
                        </td>
                        <td className="actions">
                          <button className="btn sm" onClick={() => jump(key)}>Go to slot</button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}

      {applied !== null && (
        <div className="panel panel-pad">
          <p style={{ margin: "0 0 10px" }}>
            Option {applied + 1} is in the timetable. Nothing else in the week was touched.
          </p>
          <div className="actions">
            <button className="btn" disabled={!canUndo} onClick={undo}>Put it back</button>
            <button className="btn" disabled={!canRedo} onClick={redo}>Bring it forward again</button>
            <button className="btn ghost" onClick={() => setRoute("editor")}>Open the editor</button>
          </div>
        </div>
      )}
    </div>
  );
}
