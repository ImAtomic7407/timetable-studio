import { useCallback, useEffect, useMemo, useState } from "react";
import { isBackendDomain } from "../../data/domains/registry";
import { Icon } from "../../ui/Icon";
import { useStore } from "../../store/store";
import { coverApi, type CoverDay, type CoverItem, type CoverSuggestion, type CoverWeights } from "./coverApi";
import { useLive } from "../../data/api/live";
import { Person } from "../../shell/Person";

/** How often the page asks the server again while it is open. */
const REFRESH_MS = 60_000;

/** Cards: one card per class. Grid: the day laid out like the editor, with a side panel. */
type Layout = "cards" | "grid";
const LAYOUT_KEY = "cover.layout";
const savedLayout = (): Layout => {
  try {
    return localStorage.getItem(LAYOUT_KEY) === "grid" ? "grid" : "cards";
  } catch {
    return "cards";
  }
};

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

const longDate = (date: string) => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
};

const WEIGHTS: { key: Exclude<keyof CoverWeights, "heavyAt">; label: string; hint: string }[] = [
  { key: "teachesClass", label: "Already teaches this class", hint: "Knows the students and where the syllabus is." },
  { key: "workload", label: "Has a light day", hint: "Fewer periods today counts for more." },
  { key: "sameSubject", label: "Teaches the same subject", hint: "Can carry on the lesson rather than mind the room." },
  { key: "sameStream", label: "Teaches in the same stream", hint: "Knows the course, if not this class." },
];

const REASON: Record<string, string> = {
  arrived: "Teacher came in",
  taken_back: "Taken back",
  replaced: "Another teacher assigned",
  away: "Cover teacher on leave",
};

/**
 * Cover for absent teachers. Every class whose teacher is not in, or is on
 * leave, is listed with the best teachers free to take it — only teachers
 * marked in today — and every other teacher a click away. The registrar
 * assigns one; if the absent teacher arrives before the class begins, the cover
 * is handed back on its own. Shown as cards, or as a grid like the editor.
 */
export function SubstitutionsPage() {
  if (!isBackendDomain("auth")) {
    return (
      <div className="page scroll">
        <h1>Substitutions</h1>
        <p className="lede">Sign in on the college server to see this.</p>
      </div>
    );
  }
  return <Cover />;
}

function Cover() {
  const [date, setDate] = useState<string | undefined>(undefined);
  const [day, setDay] = useState<CoverDay | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [layout, setLayoutState] = useState<Layout>(savedLayout);
  const setLayout = (next: Layout) => {
    setLayoutState(next);
    try {
      localStorage.setItem(LAYOUT_KEY, next);
    } catch {
      // Only remembers this viewer's choice; the page works without it.
    }
  };

  const refresh = useCallback(async () => {
    try {
      setDay(await coverApi.day(date));
      setLoadError(null);
    } catch (err) {
      setLoadError(message(err));
    }
  }, [date]);

  useEffect(() => {
    void refresh();
    // Changes arrive over the live line; this slow tick only moves the clock on (late, over).
    const id = window.setInterval(() => void refresh(), REFRESH_MS);
    return () => window.clearInterval(id);
  }, [refresh]);
  useLive(["cover", "leave", "attendance", "timetables", "messages"], () => void refresh());

  const act = async (key: string, run: () => Promise<CoverDay>) => {
    setBusy(key);
    setActionError(null);
    try {
      setDay(await run());
    } catch (err) {
      setActionError(message(err));
    } finally {
      setBusy(null);
    }
  };

  if (!day) {
    return (
      <div className="page scroll">
        <h1>Substitutions</h1>
        <p className="lede">{loadError ? `The day's cover did not load: ${loadError}` : "Loading the day…"}</p>
        {loadError && <button className="btn" onClick={() => void refresh()}>Try again</button>}
      </div>
    );
  }

  const covered = day.items.filter((i) => i.cover).length;
  const open = day.items.length - covered;
  const assign = (item: CoverItem, teacherKey: string) =>
    void act(`${item.sectionId}|${item.period}|${teacherKey}`, () =>
      coverApi.assign({ date: day.date, period: item.period, sectionId: item.sectionId, teacherKey }));
  const takeBack = (id: string) => void act(id, () => coverApi.takeBack(id));

  return (
    <div className="page scroll cov-page">
      <div className="page-head">
        <div>
          <h1>Substitutions</h1>
          <p className="lede">
            {longDate(day.date)}
            {day.timetable ? <> · following <strong>{day.timetable.name}</strong></> : null}
            {loadError && <span className="att-stale"> · Not updating — {loadError}</span>}
          </p>
        </div>
        <div className="page-head-tools">
          <div className="segmented" role="group" aria-label="Layout">
            <button aria-pressed={layout === "cards"} onClick={() => setLayout("cards")}>Cards</button>
            <button aria-pressed={layout === "grid"} onClick={() => setLayout("grid")}>Grid</button>
          </div>
          <input
            type="date" className="input mono" aria-label="Day"
            value={day.date} onChange={(e) => setDate(e.target.value || undefined)}
          />
          <button
            className="btn" aria-expanded={settingsOpen}
            onClick={() => setSettingsOpen((o) => !o)}
          >
            <Icon name="tune" size={15} /> Settings
          </button>
        </div>
      </div>

      {settingsOpen && (
        <CoverSettings
          weights={day.weights}
          onClose={() => setSettingsOpen(false)}
          onSaved={() => { setSettingsOpen(false); void refresh(); }}
        />
      )}

      {!day.timetable && (
        <p className="note warn">No timetable is published, so there are no classes to cover yet.</p>
      )}
      {day.timetable && !day.weekday && <p className="note warn">Sunday — no classes that day.</p>}
      {actionError && <p className="note bad">{actionError}</p>}

      <dl className="live-figs cov-figs">
        <div><dt>Need cover</dt><dd>{day.items.length}</dd></div>
        <div><dt>Covered</dt><dd className="ok">{covered}</dd></div>
        <div><dt>Still open</dt><dd className={open ? "bad" : ""}>{open}</dd></div>
      </dl>

      {layout === "grid" && day.weekday ? (
        <CoverBoard day={day} busy={busy} onAssign={assign} onTakeBack={takeBack} />
      ) : day.items.length === 0 ? (
        <div className="panel empty">
          <b>Nothing to cover</b>
          Every class {day.isToday ? "today" : "that day"} has its own teacher in.
        </div>
      ) : (
        <div className="cov-list">
          {/* Classes still to come first: those are the ones cover can still reach in time. */}
          {[...day.items].sort((a, b) => Number(a.started) - Number(b.started)).map((item) => (
            <CoverCard
              key={`${item.sectionId}|${item.period}`}
              item={item}
              busy={busy}
              onAssign={(teacherKey) => assign(item, teacherKey)}
              onTakeBack={takeBack}
            />
          ))}
        </div>
      )}

      {day.released.length > 0 && (
        <>
          <div className="section-head"><h2>Handed back</h2></div>
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>Period</th><th>Class</th><th>Teacher</th><th>Cover was</th><th>Why</th></tr></thead>
              <tbody>
                {day.released.map((r) => (
                  <tr key={r.id}>
                    <td className="mono">P{r.period}</td>
                    <td>{r.sectionName}</td>
                    <td>{r.absentName}</td>
                    <td>{r.coverName}</td>
                    <td className="muted">{REASON[r.reason] ?? r.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

function CoverCard({ item, busy, onAssign, onTakeBack }: {
  item: CoverItem;
  busy: string | null;
  onAssign: (teacherId: string) => void;
  onTakeBack: (id: string) => void;
}) {
  const { setRoute } = useStore();
  const [changing, setChanging] = useState(false);
  const showChoices = !item.cover || changing;

  return (
    <article className={`cov-card${item.cover ? " covered" : ""}`}>
      <header className="cov-head">
        <div className="cov-period">
          <span className="cov-p">P{item.period}</span>
          <span className="mono">{item.start}–{item.end}</span>
        </div>
        <div className="cov-class">
          <strong>{item.sectionName}</strong>
          <span>{item.subjectName}{item.roomName ? ` · ${item.roomName}` : ""}</span>
        </div>
        <div className="cov-absent">
          <span><Person kind="teacher" id={item.teacherKey}>{item.teacherName}</Person></span>
          <span className="att-status uncovered">{item.reason === "on_leave" ? "On leave" : "Not in yet"}</span>
        </div>
        {item.cover ? (
          <div className="cov-by">
            <span className="cov-by-label">Covered by</span>
            <strong><Person kind="teacher" id={item.cover.teacherKey}>{item.cover.teacherName}</Person></strong>
            <div className="cov-by-tools">
              <button className="btn ghost sm" onClick={() => setChanging((c) => !c)}>{changing ? "Keep" : "Change"}</button>
              <button className="btn ghost sm" disabled={busy === item.cover.id} onClick={() => onTakeBack(item.cover!.id)}>
                Take back
              </button>
            </div>
          </div>
        ) : (
          <div className="cov-by open"><span className="cov-by-label">Not covered</span></div>
        )}
      </header>

      {item.cover?.declined && item.cover.declined.answer === null && (
        <div className="cov-note cov-asked">
          <span>{item.cover.teacherName} asked to be let off: “{item.cover.declined.note}”</span>
          <button className="btn sm" onClick={() => setRoute("messages")}>Answer in Messages</button>
        </div>
      )}

      {item.started && !item.cover && (
        <p className="cov-note">This class has already begun without its teacher.</p>
      )}

      {showChoices && (
        <CoverChoices item={item} busy={busy} onAssign={(id) => { onAssign(id); setChanging(false); }} />
      )}
    </article>
  );
}

/**
 * The best teachers to cover a class, and behind one click every other
 * teacher: those also free, and those who cannot, with the reason.
 */
function CoverChoices({ item, busy, onAssign, side = false }: {
  item: CoverItem;
  busy: string | null;
  onAssign: (teacherId: string) => void;
  side?: boolean;
}) {
  const [all, setAll] = useState(false);
  const others = item.more.length + item.unavailable.length;

  return (
    <div className={`cov-choices${side ? " in-panel" : ""}`}>
      {item.suggestions.length === 0 ? (
        <p className="cov-none">No teacher who is marked in today is free this period.</p>
      ) : (
        <ol className="cov-picks">
          {item.suggestions.map((s, i) => (
            <li key={s.teacherId} className={`cov-pick${i === 0 ? " best" : ""}`}>
              <div className="cov-pick-top">
                <span className="cov-who">
                  <span className="cov-name">{s.name}</span>
                  {s.department && <span className="cov-dept">{s.department}</span>}
                </span>
                <span className="cov-score" title="Match out of 100">{s.score}</span>
              </div>
              <div className="cov-bar" aria-hidden><span style={{ width: `${s.score}%` }} /></div>
              <Reasons s={s} />
              <AssignButton item={item} teacherId={s.teacherId} busy={busy} onAssign={onAssign} />
            </li>
          ))}
        </ol>
      )}
      {others > 0 && (
        <button className="btn ghost sm cov-all-toggle" aria-expanded={all} onClick={() => setAll((a) => !a)}>
          <Icon name="chevron" size={14} />
          {all ? "Hide the other teachers" : `All teachers · ${item.more.length} more free, ${item.unavailable.length} can't`}
        </button>
      )}
      {all && <AllTeachers item={item} busy={busy} onAssign={onAssign} />}
    </div>
  );
}

/** Every teacher past the best few: the free ones can be assigned, the rest say why not. */
function AllTeachers({ item, busy, onAssign }: {
  item: CoverItem;
  busy: string | null;
  onAssign: (teacherId: string) => void;
}) {
  const [q, setQ] = useState("");
  const match = (t: { name: string; department: string }) =>
    `${t.name} ${t.department}`.toLowerCase().includes(q.trim().toLowerCase());
  const free = (q ? [...item.suggestions, ...item.more] : item.more).filter(match);
  const cant = item.unavailable.filter(match);

  return (
    <div className="cov-all">
      <input className="input" placeholder="Find a teacher by name or department" aria-label="Find a teacher"
             value={q} onChange={(e) => setQ(e.target.value)} />
      {free.length > 0 && (
        <>
          <h4 className="cov-all-head">{q ? "Free this period" : "Also free this period"} · {free.length}</h4>
          <ul className="cov-rows">
            {free.map((s) => (
              <li key={s.teacherId} className="cov-row">
                <span className="cov-who">
                  <span className="cov-name">{s.name}</span>
                  {s.department && <span className="cov-dept">{s.department}</span>}
                </span>
                <span className="cov-score sm" title="Match out of 100">{s.score}</span>
                <AssignButton item={item} teacherId={s.teacherId} busy={busy} onAssign={onAssign} />
                <Reasons s={s} />
              </li>
            ))}
          </ul>
        </>
      )}
      {cant.length > 0 && (
        <>
          <h4 className="cov-all-head">Can't cover this period · {cant.length}</h4>
          <ul className="cov-rows">
            {cant.map((u) => (
              <li key={u.teacherId} className="cov-row off">
                <span className="cov-who">
                  <span className="cov-name">{u.name}</span>
                  {u.department && <span className="cov-dept">{u.department}</span>}
                </span>
                <span className="cov-row-why">{u.why}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {free.length === 0 && cant.length === 0 && <p className="cov-none">No teacher matches “{q}”.</p>}
    </div>
  );
}

function Reasons({ s }: { s: CoverSuggestion }) {
  return (
    <ul className="cov-why">
      {s.teachesClass && <li className="good">Teaches this class</li>}
      {s.sameSubject && <li className="good">Same subject</li>}
      {s.sameStream && !s.teachesClass && <li>Same stream</li>}
      <li className={s.heavy ? "warn" : ""}>
        {s.periodsToday === 0 ? "No classes today" : `${s.periodsToday} ${s.periodsToday === 1 ? "class" : "classes"} today`}
      </li>
    </ul>
  );
}

function AssignButton({ item, teacherId, busy, onAssign }: {
  item: CoverItem;
  teacherId: string;
  busy: string | null;
  onAssign: (teacherId: string) => void;
}) {
  const mine = item.cover?.teacherKey === teacherId;
  return (
    <button className="btn sm cov-assign" disabled={busy !== null || mine} onClick={() => onAssign(teacherId)}>
      {busy === `${item.sectionId}|${item.period}|${teacherId}` ? "Assigning…" : mine ? "Assigned" : "Assign"}
    </button>
  );
}

/**
 * The day laid out like the editor: every class down the side, the periods
 * across. Classes needing cover stand out; pick one to see who can take it.
 */
function CoverBoard({ day, busy, onAssign, onTakeBack }: {
  day: CoverDay;
  busy: string | null;
  onAssign: (item: CoverItem, teacherId: string) => void;
  onTakeBack: (id: string) => void;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [onlyNeeds, setOnlyNeeds] = useState(false);
  const pick = (key: string) => { setPicked(key); setOpen(true); };

  // Esc tucks the panel away again, like closing any other side sheet.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  const { grid } = day;
  const itemAt = useMemo(() => new Map(day.items.map((i) => [`${i.sectionId}|${i.period}`, i])), [day.items]);
  const cellAt = useMemo(() => new Map(grid.cells.map((c) => [`${c.sectionId}|${c.period}`, c])), [grid.cells]);

  // Until one is picked, show the first class still waiting for cover.
  const fallback = day.items.find((i) => !i.cover && !i.started) ?? day.items.find((i) => !i.cover) ?? day.items[0];
  const selected = (picked ? itemAt.get(picked) : undefined) ?? fallback ?? null;
  const selectedKey = selected ? `${selected.sectionId}|${selected.period}` : null;

  const used = new Set(grid.cells.map((c) => c.period));
  const periods = grid.periods.filter((p) => used.has(p.n));
  const needs = new Set(day.items.map((i) => i.sectionId));
  const rows = grid.sections.filter((s) => (onlyNeeds ? needs.has(s.id) : grid.cells.some((c) => c.sectionId === s.id)));
  const waiting = day.items.filter((i) => !i.cover).length;

  return (
    <div className={`cov-board${open ? " open" : ""}`}>
      <div className="cov-board-main">
        <div className="cov-board-tools">
          <label className="check">
            <input type="checkbox" checked={onlyNeeds} onChange={(e) => setOnlyNeeds(e.target.checked)} />
            <span>Only classes needing cover</span>
          </label>
          <span className="cov-key need">Needs cover</span>
          <span className="cov-key covered">Covered</span>
        </div>
        <div className="cov-grid-wrap">
          <table className="cov-grid">
            <thead>
              <tr>
                <th className="cov-grid-corner">Class</th>
                {periods.map((p) => (
                  <th key={p.n} className={p.n === grid.lunchAfter ? "lunch" : undefined}>
                    <b>P{p.n}</b><span className="mono">{p.start}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.id}>
                  <th scope="row">{s.name}</th>
                  {periods.map((p) => {
                    const key = `${s.id}|${p.n}`;
                    const need = itemAt.get(key);
                    const cell = cellAt.get(key);
                    return (
                      <td key={p.n} className={p.n === grid.lunchAfter ? "lunch" : undefined}>
                        {need ? (
                          <button
                            className={`cov-cell need${need.cover ? " covered" : ""}${open && key === selectedKey ? " sel" : ""}`}
                            aria-pressed={open && key === selectedKey} onClick={() => pick(key)}
                          >
                            <b>{cell?.subject ?? need.subjectName}</b>
                            <span>{need.cover ? need.cover.teacherName : need.teacherName}</span>
                            <i>{need.cover ? "Covered" : "Needs cover"}</i>
                          </button>
                        ) : cell ? (
                          <div className="cov-cell"><b>{cell.subject}</b><span>{cell.teacherName}</span></div>
                        ) : null}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {!open && (
        <button className="cov-pull" onClick={() => setOpen(true)} aria-label="Show cover panel">
          <Icon name="chevron" size={14} />
          <span>Cover</span>
          {waiting > 0 && <b className="mono">{waiting}</b>}
        </button>
      )}
      <div className="cov-scrim" onClick={() => setOpen(false)} aria-hidden />
      <aside className="panel cov-side" aria-label="Cover for the class picked" aria-hidden={!open} inert={!open}>
        <button className="cov-side-x" onClick={() => setOpen(false)} aria-label="Hide cover panel">
          <Icon name="close" size={14} />
        </button>
        {selected ? (
          <>
            <div className="cov-side-head">
              <span className="eyebrow">Period {selected.period} · {selected.start}–{selected.end}</span>
              <h3>{selected.sectionName}</h3>
              <p>{selected.subjectName}{selected.roomName ? ` · ${selected.roomName}` : ""}</p>
              <p>
                {selected.teacherName}{" "}
                <span className="att-status uncovered">{selected.reason === "on_leave" ? "On leave" : "Not in yet"}</span>
              </p>
              {selected.cover ? (
                <div className="cov-side-by">
                  <span>Covered by <strong>{selected.cover.teacherName}</strong></span>
                  <button className="btn ghost sm" disabled={busy === selected.cover.id}
                          onClick={() => onTakeBack(selected.cover!.id)}>Take back</button>
                </div>
              ) : (
                <p className="cov-side-open">
                  Not covered{selected.started ? " — this class has already begun" : ""}
                </p>
              )}
            </div>
            <div className="cov-side-body">
              <h4 className="cov-all-head">{selected.cover ? "Change to" : "Best to cover"}</h4>
              <CoverChoices key={selectedKey} item={selected} busy={busy} side
                            onAssign={(id) => onAssign(selected, id)} />
            </div>
          </>
        ) : (
          <div className="cov-side-body"><p className="cov-none">Nothing to cover {day.isToday ? "today" : "that day"}.</p></div>
        )}
      </aside>
    </div>
  );
}

/** The college's weights for choosing cover — how much each reason counts. */
function CoverSettings({ weights, onClose, onSaved }: {
  weights: CoverWeights;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState<CoverWeights>(weights);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const total = WEIGHTS.reduce((n, w) => n + draft[w.key], 0);

  const save = async (reset = false) => {
    setSaving(true);
    setError(null);
    try {
      await coverApi.saveSettings(reset ? { reset: true } : draft);
      onSaved();
    } catch (err) {
      setError(message(err));
    } finally {
      setSaving(false);
    }
  };

  const set = (key: keyof CoverWeights, value: number) => setDraft((d) => ({ ...d, [key]: value }));

  return (
    <section className="panel cov-settings" aria-label="Cover settings">
      <div className="cov-settings-head">
        <div>
          <h2>How cover is chosen</h2>
          <p>Each free teacher is scored out of 100. Raise what matters more; set a reason to 0 to ignore it.</p>
        </div>
        <button className="btn ghost sm" onClick={onClose} aria-label="Close settings"><Icon name="close" size={14} /></button>
      </div>

      <div className="cov-weights">
        {WEIGHTS.map((w) => (
          <label key={w.key} className="cov-weight">
            <span className="cov-weight-name">{w.label}<small>{w.hint}</small></span>
            <input
              type="range" min={0} max={100} step={5} value={draft[w.key]}
              onChange={(e) => set(w.key, Number(e.target.value))}
            />
            <input
              type="number" className="input mono" min={0} max={100} value={draft[w.key]}
              onChange={(e) => set(w.key, Math.max(0, Math.min(100, Math.round(Number(e.target.value) || 0))))}
            />
            <span className="cov-share mono">{total ? Math.round((100 * draft[w.key]) / total) : 0}%</span>
          </label>
        ))}
        <label className="cov-weight">
          <span className="cov-weight-name">
            A day counts as full from
            <small>A teacher with this many classes gets nothing for a light day.</small>
          </span>
          <span />
          <input
            type="number" className="input mono" min={1} max={8} value={draft.heavyAt}
            onChange={(e) => set("heavyAt", Math.max(1, Math.min(8, Math.round(Number(e.target.value) || 1))))}
          />
          <span className="cov-share">periods</span>
        </label>
      </div>

      {total === 0 && <p className="note warn">At least one reason must count for something.</p>}
      {error && <p className="note bad">{error}</p>}

      <div className="cov-settings-foot">
        <button className="btn ghost sm" disabled={saving} onClick={() => void save(true)}>Back to the usual weights</button>
        <span className="grow" />
        <button className="btn ghost sm" disabled={saving} onClick={onClose}>Cancel</button>
        <button className="btn primary sm" disabled={saving || total === 0} onClick={() => void save()}>Save</button>
      </div>
    </section>
  );
}
