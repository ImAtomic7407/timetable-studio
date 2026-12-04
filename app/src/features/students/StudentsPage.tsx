import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useStore } from "../../store/store";
import { useLive } from "../../data/api/live";
import { isBackendDomain } from "../../data/domains/registry";
import {
  classCatalogue, countStudents, joinedYears, listStudents,
  type ClassStream, type Student, type StudentSort, type StatusFilter,
} from "../../data/api/students";
import { Icon } from "../../ui/Icon";
import { countPendingMemberships, listStudentFields, type StudentField } from "../../data/api/studentFields";
import { PagedEnd } from "../admin/PagedEnd";
import { StaleLine } from "../admin/StaleLine";
import { PAGE, usePaged } from "../admin/usePaged";
import { ClassListModal } from "./ClassListModal";
import { StatusModal } from "./StatusModal";
import { StudentProfilePage } from "./StudentProfile";
import { ScanCardModal } from "../library/ScanCardModal";
import { StudentModal } from "./StudentModal";
import { afterSave, closeForm, formFrom, type Dialog } from "./dialogs";
import { StudentSettings } from "./StudentSettings";
import { WaitingModal } from "./WaitingModal";
import { cellText, headingChipText, headingChoices, listFields, waitingText } from "./fields";
import {
  activeChips, filterCount, isNarrowed, joinedOptions, matches, notInTimetable, phoneText, resultsLine, sectionOptions, showingText,
  stateText, streamOptions, yearOptions,
  NO_FILTER, STATUS_CHOICES, type ChipKey, type Filter,
} from "./classes";


/**
 * The students, as the server holds them: each one in a stream, a year and a
 * class letter, with a roll number like 26BCA235 that the system makes. Every
 * column that can be narrowed has its own list in its heading, made of the values
 * that column really has, so anyone can filter on any field straight from the table.
 * Above the table one line says how many students that finds and which narrowings are on.
 * Only those who may manage students see the buttons to add, change or mark as left.
 */
export function StudentsPage() {
  return isBackendDomain("users") ? <ServerStudents /> : (
    <div className="page scroll">
      <div className="page-head">
        <div>
          <h1>Students</h1>
          <p className="lede">Sign in on the college server to see this.</p>
        </div>
      </div>
    </div>
  );
}

/** A column heading with its own list: "All", then every value the column has, sorted. */
function HeadFilter({ label, value, active, onChange, sort, children }: {
  label: string; value: string; active: boolean; onChange: (v: string) => void;
  /** Present when the heading can also sort the table. */
  sort?: { on: boolean; descending?: boolean; choose: () => void };
  children: ReactNode;
}) {
  return (
    <th className="th-filter-cell" aria-sort={sort?.on ? (sort.descending ? "descending" : "ascending") : undefined}>
      <label className="th-filter" data-active={active || undefined}>
        {sort ? (
          <button type="button" className="th-sort" data-on={sort.on || undefined} onClick={(e) => { e.preventDefault(); sort.choose(); }}>{label}</button>
        ) : <span>{label}</span>}
        <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={`${label}: show only`}>
          <option value="">All</option>
          {children}
        </select>
      </label>
    </th>
  );
}

/** A heading that can only sort. */
function SortHead({ label, on, choose }: { label: string; on: boolean; choose: () => void }) {
  return (
    <th className="plain" aria-sort={on ? "ascending" : undefined}>
      <button type="button" className="th-sort" data-on={on || undefined} onClick={choose}>{label}</button>
    </th>
  );
}

function ServerStudents() {
  const { permitted, toast, serverKeys, focus } = useStore();
  const canManage = permitted("students.manage");
  const canContacts = permitted("students.contacts");
  const canSettings = permitted("students.settings");
  const canMemberships = permitted("students.memberships");
  // Server permission only (no local twin): whether the profile may show attendance.
  const canAttendance = !!serverKeys?.includes("attendance.records");
  const [view, setView] = useState<"list" | "settings">("list");
  /** The fields staff added in the student settings. Empty while loading or when the server has none. */
  const [fields, setFields] = useState<StudentField[]>([]);
  /** Narrowings on those fields: field id to the answer chosen in its heading. */
  const [cf, setCf] = useState<Record<string, string>>({});
  const [waiting, setWaiting] = useState(0);
  const [catalogue, setCatalogue] = useState<ClassStream[] | null>(null);
  const [years, setYears] = useState<number[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [filter, setFilter] = useState<Filter>(NO_FILTER);
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<StatusFilter>("active");
  const [sort, setSort] = useState<StudentSort>("roll");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [stale, setStale] = useState(false);
  /** When this page last wrote something, so its own change is not announced back as "someone else's". */
  const wrote = useRef(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const refocus = useRef(false);

  // A pause after the last key, so typing a name does not ask the server for every letter.
  useEffect(() => { const t = setTimeout(() => setQ(typed.trim()), 250); return () => clearTimeout(t); }, [typed]);

  const refreshLists = () => {
    Promise.all([classCatalogue(), joinedYears()])
      .then(([c, y]) => { setCatalogue(c); setYears(y); setLoadFailed(false); })
      .catch(() => setLoadFailed(true));
  };
  useEffect(refreshLists, []);
  const loadFields = () => { listStudentFields().then(setFields).catch(() => setFields([])); };
  useEffect(loadFields, []);

  const rows = catalogue ?? [];
  const set = (part: Partial<Filter>) => setFilter((f) => ({ ...f, ...part }));

  const query = useMemo(
    () => ({ stream: filter.stream || undefined, year: filter.year, section: filter.section || undefined, admissionYear: filter.joined, q, status, cf }),
    [filter.stream, filter.year, filter.section, filter.joined, q, status, cf],
  );

  const list = usePaged<Student>(
    (before) => listStudents({ ...query, sort, before, limit: PAGE }),
    [query, sort],
  );

  // How many students the same narrowing finds in all: the list itself only comes a page at a time.
  const [tick, setTick] = useState(0);
  const countKey = JSON.stringify(query) + "|" + tick;
  const [counted, setCounted] = useState<{ key: string; n: number | null }>({ key: "", n: null });
  useEffect(() => {
    let current = true;
    countStudents(query)
      .then((n) => { if (current) setCounted({ key: countKey, n }); })
      .catch(() => { if (current) setCounted({ key: countKey, n: -1 }); });
    return () => { current = false; };
  }, [countKey, query]);
  const total = counted.key === countKey ? counted.n : null;
  const countFailed = total === -1;

  const clubFieldsExist = fields.some((f) => f.kind === "MEMBERSHIP" && !f.archived);
  useEffect(() => {
    if (!clubFieldsExist || !(canMemberships || canManage)) { setWaiting(0); return; }
    let current = true;
    countPendingMemberships().then((n) => { if (current) setWaiting(n); }).catch(() => { if (current) setWaiting(0); });
    return () => { current = false; };
  }, [clubFieldsExist, canMemberships, canManage, tick]);

  useLive(["students"], () => {
    refreshLists();
    loadFields();
    setTick((t) => t + 1);
    if (Date.now() - wrote.current > 2500) setStale(true);
  });

  const reloadAll = () => { wrote.current = Date.now(); setStale(false); refreshLists(); setTick((t) => t + 1); list.reload(); };
  const saved = (row: Student) => {
    wrote.current = Date.now();
    const shown = matches(row, filter) && (status === "all" || (status === "active") === (row.status === "ACTIVE"));
    if (shown) list.replace(row); else list.remove(row.id);
    refreshLists();
    setTick((t) => t + 1);
    setDialog(afterSave);
  };

  // Opened from a request on the notice board: that field's answers show as a column too.
  const columns = listFields(fields, canContacts, focus?.field);
  const customChips = Object.entries(cf).flatMap(([id, v]) => {
    const f = fields.find((x) => x.id === id);
    return f ? [{ id, text: headingChipText(f, v) }] : [];
  });
  const narrowed = isNarrowed(filter, q, status) || customChips.length > 0;
  const chips = activeChips(filter, status);
  const filtersOn = filterCount(filter) + (status !== "active" ? 1 : 0) + customChips.length;
  const setField = (id: string, v: string) => setCf((cur) => { const next = { ...cur }; if (v) next[id] = v; else delete next[id]; return next; });

  /** Takes one narrowing off, or all of them. Focus goes to what is left of the line, so a keyboard user is not dropped on the page. */
  const clearOne = (key: ChipKey) => {
    refocus.current = true;
    if (key === "status") setStatus("active");
    else if (key === "year") set({ year: null });
    else if (key === "joined") set({ joined: null });
    else set({ [key]: "" } as Partial<Filter>);
  };
  const clear = () => { refocus.current = true; setFilter(NO_FILTER); setTyped(""); setQ(""); setStatus("active"); setCf({}); };
  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    (resultsRef.current?.querySelector<HTMLButtonElement>("button") ?? searchRef.current)?.focus();
  }, [filter, status, q, cf]);

  const note = notInTimetable(rows);
  const line = countFailed ? "" : list.state === "loading" && list.items.length === 0 && total === null ? "Finding students…" : resultsLine(total, narrowed, q);
  const paging = showingText(list.items.length, total && total > 0 ? total : null);
  const sentence = [line, ...chips.map((c) => c.text), ...customChips.map((c) => c.text)].filter(Boolean).join(", ");
  const showCurrent = status === "all";
  const nothing = q ? `No student matches “${q}”. Check the spelling or search by roll no.` : narrowed ? "No student fits these choices." : "No students here yet.";

  if (view === "settings" && canSettings) {
    return <StudentSettings onBack={() => { setView("list"); loadFields(); setTick((t) => t + 1); list.reload(); }} toast={toast} />;
  }

  return (
    <div className="page scroll">
      <div className="page-head">
        <div>
          <h1>Students</h1>
        </div>
        <div className="page-head-tools">
          <button className="btn ghost" onClick={() => setDialog({ kind: "scan" })}><Icon name="scan" size={14} /> Scan a card</button>
          {canSettings && <button className="btn ghost" onClick={() => setView("settings")}><Icon name="cog" size={14} /> Settings</button>}
          {canManage && <button className="btn" onClick={() => setDialog({ kind: "list" })}>Add a class list</button>}
          {canManage && <button className="btn primary" onClick={() => setDialog({ kind: "add" })}><Icon name="plus" size={14} /> Add a student</button>}
        </div>
      </div>

      {stale && <StaleLine what="The students" onReload={reloadAll} />}
      {note && <p className="page-note">{note}</p>}
      {waiting > 0 && (
        <p className="waiting-line">
          <span className="pill gold">{waiting}</span> waiting for confirmation to join a club
          <button type="button" className="btn sm" onClick={() => setDialog({ kind: "waiting" })}>{canMemberships ? "Answer them…" : "See who…"}</button>
        </p>
      )}

      <section className="students-wrap" data-filters={filtersOpen ? "open" : "closed"} aria-label="Students">
        <div className="filter-bar">
          <input ref={searchRef} className="input search wide" type="search" aria-label="Find a student" value={typed} onChange={(e) => setTyped(e.target.value)}
                 placeholder={canContacts ? "Name, roll no., phone or email" : "Name or roll no."} />
          <button type="button" className="btn filters-toggle" aria-expanded={filtersOpen} aria-controls="students-heads" onClick={() => setFiltersOpen((o) => !o)}>
            <Icon name="tune" size={14} /> {filtersOn ? `Filters · ${filtersOn}` : "Filters"}
          </button>
        </div>

        <div className="results-line" ref={resultsRef} aria-live="polite">
          {loadFailed ? (
            <span className="results-text">Could not load the lists. <button className="btn sm" onClick={refreshLists}>Try again</button></span>
          ) : (
            <span className="results-text" data-busy={line === "Finding students…" || undefined}>{line}</span>
          )}
          {paging && <span className="results-more">{paging}</span>}
          {chips.map((c) => (
            <button key={c.key} type="button" className="chip primary chip-x" onClick={() => clearOne(c.key)}>
              {c.text}<Icon name="close" size={11} /><span className="sr-only"> Remove the {c.text} filter</span>
            </button>
          ))}
          {customChips.map((c) => (
            <button key={c.id} type="button" className="chip primary chip-x" onClick={() => { refocus.current = true; setField(c.id, ""); }}>
              {c.text}<Icon name="close" size={11} /><span className="sr-only"> Remove the {c.text} filter</span>
            </button>
          ))}
          {narrowed && <button type="button" className="btn sm ghost clear-all" onClick={clear}>Clear filters</button>}
        </div>

        <div className="table-wrap">
          <table className="data students-table" aria-busy={list.state === "loading" || undefined}>
            <caption className="sr-only">{sentence}</caption>
            <thead id="students-heads">
              <tr>
                <SortHead label="Roll no." on={sort === "roll"} choose={() => setSort("roll")} />
                <SortHead label="Name" on={sort === "name"} choose={() => setSort("name")} />
                <HeadFilter label="Stream" value={filter.stream} active={!!filter.stream} onChange={(v) => set({ stream: v })}>
                  {streamOptions(rows).map((c) => <option key={c} value={c}>{c}</option>)}
                </HeadFilter>
                <HeadFilter label="Year" value={filter.year === null ? "" : String(filter.year)} active={filter.year !== null}
                            onChange={(v) => set({ year: v ? Number(v) : null })}>
                  {yearOptions(rows).map((y) => <option key={y} value={y}>{y}</option>)}
                </HeadFilter>
                <HeadFilter label="Section" value={filter.section} active={!!filter.section} onChange={(v) => set({ section: v })}>
                  {sectionOptions(rows).map((s) => <option key={s} value={s}>{s}</option>)}
                </HeadFilter>
                <HeadFilter label="Joined" value={filter.joined === null ? "" : String(filter.joined)} active={filter.joined !== null}
                            onChange={(v) => set({ joined: v ? Number(v) : null })}
                            sort={{ on: sort === "joined", descending: true, choose: () => setSort("joined") }}>
                  {joinedOptions(years, filter.joined).map((y) => <option key={y} value={y}>{y}</option>)}
                </HeadFilter>
                {canContacts && <th className="plain col-phone">Phone</th>}
                {columns.map((f) => {
                  const choices = f.inHeading ? headingChoices(f) : [];
                  return choices.length > 0 ? (
                    <HeadFilter key={f.id} label={f.label} value={cf[f.id] ?? ""} active={!!cf[f.id]} onChange={(v) => setField(f.id, v)}>
                      {choices.map((c) => <option key={c.value} value={c.value}>{c.text}</option>)}
                    </HeadFilter>
                  ) : <th key={f.id} className="plain">{f.label}</th>;
                })}
                <th className="th-filter-cell">
                  <label className="th-filter" data-active={status !== "active" || undefined}>
                    <span>Status</span>
                    <select value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)} aria-label="Status: show only">
                      {STATUS_CHOICES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                    </select>
                  </label>
                </th>
                {(canManage || canContacts) && <th className="plain"><span className="sr-only">Actions</span></th>}
              </tr>
            </thead>
            <tbody>
              {list.items.map((s) => {
                const word = stateText(s.status, s.statusOn, showCurrent);
                return (
                  // A click anywhere on the row opens the profile; the name is the button for the keyboard.
                  <tr key={s.id} className={s.status === "ACTIVE" ? "row-link" : "row-link is-left"}
                      onClick={(e) => { if (!(e.target as HTMLElement).closest("button, a, input, select, label")) setDialog({ kind: "profile", id: s.id }); }}>
                    <td className="mono roll">{s.rollNo}</td>
                    <td className="name">
                      <button type="button" className="name-link" onClick={() => setDialog({ kind: "profile", id: s.id })}>{s.name}</button>
                      {s.status !== "ACTIVE" && s.statusReason && <span className="sub">{s.statusReason}</span>}
                    </td>
                    <td className="facet" data-label="Stream">{s.streamCode}</td>
                    <td className="facet" data-label="Year">{s.year}</td>
                    <td className="facet" data-label="Section">{s.section}</td>
                    <td className="facet" data-label="Joined">{s.admissionYear}</td>
                    {canContacts && <td className="phone mono col-phone" data-label="Phone">{phoneText(s.details?.phone) || <span className="muted">—</span>}</td>}
                    {columns.map((f) => (
                      <td key={f.id} className="facet custom" data-label={f.label}>
                        {cellText(f, s) || (waitingText(f, s).length === 0 && <span className="muted">—</span>)}
                        {waitingText(f, s).map((w) => <span key={w} className="pill quiet wait-pill">Waiting: {w}</span>)}
                      </td>
                    ))}
                    <td className="state">{word && (s.status === "ACTIVE" ? <span className="muted">{word}</span> : <span className="pill quiet">{word}</span>)}</td>
                    {(canManage || canContacts) && (
                      <td className="actions">
                        <div className="row-actions">
                          {canManage ? (
                            <>
                              <button className="btn sm" onClick={() => setDialog({ kind: "edit", student: s })}>Edit<span className="sr-only"> {s.name}</span></button>
                              <button className="btn sm" onClick={() => setDialog({ kind: "status", student: s })}>
                                {s.status === "ACTIVE" ? "Change status…" : "Bring back…"}<span className="sr-only"> of {s.name}</span>
                              </button>
                            </>
                          ) : (
                            <button className="btn sm" onClick={() => setDialog({ kind: "profile", id: s.id })}>Details<span className="sr-only"> of {s.name}</span></button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <PagedEnd list={list} nothing={nothing} />
      </section>

      <p className="page-note">Roll numbers are made by the system and never change: the year joined, the stream's own code, then the number among everyone admitted that year. 26BCA235 is 2026, BCA, number 235; a BBA student gets 26BBA…</p>

      {canManage && dialog?.kind === "list" && <ClassListModal onDone={reloadAll} onClose={() => setDialog(null)} toast={toast} />}
      {canManage && dialog?.kind === "add" && (
        <StudentModal catalogue={rows} start={filter} canContacts={canContacts} fields={fields} canMemberships={canMemberships} onClubsChanged={reloadAll} onSaved={saved} onAdded={reloadAll} onClose={() => setDialog(null)} toast={toast} />
      )}
      {canManage && dialog?.kind === "edit" && (
        <StudentModal catalogue={rows} student={dialog.student} start={filter} canContacts={canContacts} fields={fields} canMemberships={canMemberships} onClubsChanged={reloadAll} onSaved={saved} onAdded={reloadAll} onClose={() => setDialog(closeForm)} toast={toast} />
      )}
      {dialog?.kind === "scan" && <ScanCardModal onFound={(id) => setDialog({ kind: "profile", id })} onClose={() => setDialog(null)} />}
      {dialog?.kind === "profile" && (
        <StudentProfilePage studentId={dialog.id} fields={fields} canContacts={canContacts} canAttendance={canAttendance}
          onEdit={canManage ? (s) => setDialog(formFrom("edit", s, dialog.id)) : undefined}
          onStatus={canManage ? (s) => setDialog(formFrom("status", s, dialog.id)) : undefined}
          onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === "waiting" && (
        <WaitingModal canDecide={canMemberships} onAnswered={reloadAll} onClose={() => setDialog(null)} toast={toast} />
      )}
      {canManage && dialog?.kind === "status" && (
        <StatusModal catalogue={rows} student={dialog.student} onSaved={saved} onClose={() => setDialog(closeForm)} toast={toast} />
      )}
    </div>
  );
}
