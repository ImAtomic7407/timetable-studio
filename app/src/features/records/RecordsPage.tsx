import { useCallback, useEffect, useRef, useState } from "react";
import { apiRequest } from "../../data/api/apiClient";
import { isBackendDomain } from "../../data/domains/registry";
import { useLive } from "../../data/api/live";
import { Tabs, tabIds } from "../../ui/Tabs";
import { listStudentFields, type StudentField } from "../../data/api/studentFields";
import { useStore } from "../../store/store";
import { PagedEnd } from "../admin/PagedEnd";
import { StudentProfilePage } from "../students/StudentProfile";
import { StaleLine } from "../admin/StaleLine";
import { PAGE, usePaged } from "../admin/usePaged";
import { downloadXlsx, type Sheet } from "./xlsx";
import { printPage } from "../../native/files";
import {
  arrivalText, classesFor, clockOf, dayText, fileFor, isShort, isoOf, METHOD_TEXT, percentText, presetRange, PRESETS,
  percentLines, rangeProblem, rangeText, registerListSheets, registerSheets, percentSheets, SHORT_OF, splitRegister, STATUS_TEXT, STUDENT_STATUS_TEXT, STUDENT_SPAN,
  streamsOf, TEACHER_SPAN, teacherDaySheets, teacherRangeSheets,
  type ClassOption, type PercentSort, type Register, type RegisterList, type RegisterRow, type StudentPercentages, type TeacherDay, type TeacherRange,
} from "./records";
import { Person } from "../../shell/Person";

/**
 * Attendance records (permission `attendance.records`): teachers' arrivals and
 * students' class registers, on two tabs that never mix. Everything shown can
 * be saved as an Excel file or printed (the browser's print window also saves
 * a PDF). Read only: marks are changed where they are taken.
 */
export function RecordsPage() {
  const [tab, setTab] = useState<"teachers" | "students">(() => (wanted ? "students" : "teachers"));
  if (!isBackendDomain("auth")) {
    return (
      <div className="page scroll">
        <h1>Attendance records</h1>
        <p className="lede">Sign in on the college server to see this.</p>
      </div>
    );
  }
  return (
    <div className="page scroll rec-page">
      <div className="page-head">
        <div>
          <h1>Attendance records</h1>
        </div>
      </div>
      <Tabs id="records" label="Records of" value={tab} onChange={setTab}
            tabs={[{ key: "teachers", text: "Teachers" }, { key: "students", text: "Students" }]} />
      <section role="tabpanel" id={tabIds("records", tab).panel} aria-labelledby={tabIds("records", tab).tab}>
        {tab === "teachers" ? <TeachersPanel /> : <StudentsPanel />}
      </section>
    </div>
  );
}

// ---- Shared pieces -------------------------------------------------------------------------

/** One answer from the server, asked again when `url` changes or `reload` is called. Old answers are thrown away. */
function useAnswer<T>(url: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const turn = useRef(0);
  const reload = useCallback(() => {
    if (!url) { setData(null); setError(null); return; }
    const mine = ++turn.current;
    setLoading(true);
    apiRequest<T>(url)
      .then((d) => { if (mine === turn.current) { setData(d); setError(null); } })
      .catch((e: Error) => { if (mine === turn.current) setError(e.message || "Could not load this."); })
      .finally(() => { if (mine === turn.current) setLoading(false); });
  }, [url]);
  useEffect(reload, [reload]);
  return { data, error, loading, reload };
}

function RangePicker({ from, to, max, onChange }: { from: string; to: string; max: number; onChange: (r: { from: string; to: string }) => void }) {
  const today = isoOf(new Date());
  const on = PRESETS.find((p) => { const r = presetRange(p.key); return r.from === from && r.to === to; })?.key;
  return (
    <div className="rec-range">
      <div className="chips" role="group" aria-label="Days">
        {PRESETS.filter((p) => { const r = presetRange(p.key); return rangeProblem(r.from, r.to, max) === null; }).map((p) => (
          <button key={p.key} className="chip" aria-pressed={on === p.key} onClick={() => onChange(presetRange(p.key))}>{p.text}</button>
        ))}
      </div>
      <label className="rec-date">
        <span>From</span>
        <input type="date" className="input mono" value={from} max={today} onChange={(e) => onChange({ from: e.target.value, to })} />
      </label>
      <label className="rec-date">
        <span>To</span>
        <input type="date" className="input mono" value={to} max={today} onChange={(e) => onChange({ from, to: e.target.value })} />
      </label>
    </div>
  );
}

function SaveButtons({ disabled, onExcel }: { disabled: boolean; onExcel: () => void | Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const excel = async () => {
    setBusy(true); setErr(null);
    try { await onExcel(); } catch (e) { setErr(e instanceof Error ? e.message : "The file could not be made."); } finally { setBusy(false); }
  };
  return (
    <div className="rec-save">
      <button className="btn sm" disabled={disabled || busy} onClick={() => void excel()}>{busy ? "Making the file…" : "Download Excel"}</button>
      <button className="btn sm" disabled={disabled} onClick={() => void printPage("Attendance records")}>Print or save as PDF</button>
      {err && <p className="note warn" role="alert">{err}</p>}
    </div>
  );
}

/** Only on paper: what this is and when it was printed. */
function PrintHead({ what, range }: { what: string; range: string }) {
  return (
    <div className="rec-print-head" aria-hidden="true">
      <strong>Demo University, Rivertown · {what}</strong>
      <span>{range} · printed {dayText(isoOf(new Date()))}, {clockOf(new Date().toISOString())}</span>
    </div>
  );
}

const Problem = ({ text }: { text: string | null }) => (text ? <p className="note warn" role="status">{text}</p> : null);

// ---- Teachers ------------------------------------------------------------------------------

function TeachersPanel() {
  const [range, setRange] = useState(() => presetRange("today"));
  const problem = rangeProblem(range.from, range.to, TEACHER_SPAN);
  const oneDay = !problem && range.from === range.to;
  const day = useAnswer<TeacherDay>(oneDay ? `/api/attendance-records/teachers/day?date=${range.from}` : null);
  const span = useAnswer<TeacherRange>(!problem && !oneDay ? `/api/attendance-records/teachers/range?${new URLSearchParams(range)}` : null);
  useLive(["attendance"], () => (oneDay ? day.reload() : span.reload()));

  const ready = oneDay ? !!day.data : !!span.data;
  const error = oneDay ? day.error : span.error;
  const excel = () => {
    const sheets: Sheet[] = oneDay ? teacherDaySheets(day.data!) : teacherRangeSheets(span.data!);
    return downloadXlsx(sheets, fileFor("Teacher attendance", range.from, range.to));
  };

  return (
    <>
      <PrintHead what="Teacher attendance" range={rangeText(range.from, range.to)} />
      <div className="rec-tools">
        <RangePicker from={range.from} to={range.to} max={TEACHER_SPAN} onChange={setRange} />
        <SaveButtons disabled={!ready || !!problem} onExcel={excel} />
      </div>
      <Problem text={problem ?? error} />
      {oneDay && day.data && <TeacherDayTable d={day.data} />}
      {!oneDay && span.data && <TeacherRangeTables r={span.data} />}
      {(day.loading || span.loading) && !ready && <p className="muted rec-wait">Loading…</p>}
    </>
  );
}

function TeacherDayTable({ d }: { d: TeacherDay }) {
  const tally: [string, number, string][] = [
    ["On time", d.counts.on_time, "on_time"], ["Late", d.counts.late, "late"], ["Half day", d.counts.half_day, "half_day"],
    ["On leave", d.counts.on_leave, "on_leave"], [d.isToday ? "Not in yet" : "Not in", d.counts.not_in, "not_in"],
  ];
  return (
    <>
      <ul className="rec-tally" aria-label="Totals">
        {tally.map(([label, n, k]) => <li key={k}><span className={`att-status ${k}`}>{label}</span><strong>{n}</strong></li>)}
        <li><span className="muted">Teachers</span><strong>{d.counts.total}</strong></li>
      </ul>
      {!d.weekday && <p className="note warn">Sunday: no classes.</p>}
      <div className="table-wrap">
        <table className="data stacked rec-table rec-teach">
          <thead><tr><th>Teacher</th><th>Status</th><th>Arrived</th><th>Marked by</th><th>Classes</th></tr></thead>
          <tbody>
            {d.teachers.map((t) => (
              <tr key={t.key}>
                <td className="name"><Person kind="teacher" id={t.key}>{t.name}</Person>{t.streams.length > 0 && <span className="muted rec-sub"> · {t.streams.join(", ")}</span>}</td>
                <td><span className={`att-status ${t.status}`}>{t.status === "not_in" && d.isToday ? "Not in yet" : STATUS_TEXT[t.status]}</span></td>
                <td className="tnum" data-label="Arrived">{arrivalText(t)}</td>
                <td data-label="Marked by">{t.method ? METHOD_TEXT[t.method] : ""}</td>
                <td className="num" data-label="Classes">{t.periods}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted rec-foot">On time until {d.times.onTimeUntil}; half day after {d.times.halfDayAfter}.</p>
    </>
  );
}

function TeacherRangeTables({ r }: { r: TeacherRange }) {
  const [show, setShow] = useState<"sum" | "days">("sum");
  return (
    <>
      <div className="segmented rec-switch" role="group" aria-label="Show">
        <button aria-pressed={show === "sum"} onClick={() => setShow("sum")}>Each teacher</button>
        <button aria-pressed={show === "days"} onClick={() => setShow("days")}>Day by day</button>
      </div>
      {show === "sum" ? (
        <div className="table-wrap">
          <table className="data rec-table">
            <thead><tr><th>Teacher</th><th className="num">Days</th><th className="num">On time</th><th className="num">Late</th><th className="num">Half day</th><th className="num">On leave</th><th className="num">Not in</th><th className="num">Minutes late</th></tr></thead>
            <tbody>
              {r.teachers.map((t) => (
                <tr key={t.key}>
                  <td className="name"><Person kind="teacher" id={t.key}>{t.name}</Person></td><td className="num">{t.days}</td><td className="num">{t.on_time}</td>
                  <td className="num">{t.late}</td><td className="num">{t.half_day}</td><td className="num">{t.on_leave}</td>
                  <td className={`num${t.not_in ? " rec-bad" : ""}`}>{t.not_in}</td><td className="num">{t.minutesLate}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {r.teachers.length === 0 && <p className="muted rec-empty">No teacher had classes on these days.</p>}
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data stacked rec-table rec-lines">
            <thead><tr><th>Date</th><th>Teacher</th><th>Status</th><th>Arrived</th><th>Marked by</th></tr></thead>
            <tbody>
              {r.lines.map((l) => (
                <tr key={`${l.date}|${l.key}`}>
                  <td className="tnum">{dayText(l.date)}</td>
                  <td className="name"><Person kind="teacher" id={l.key}>{l.name}</Person></td>
                  <td><span className={`att-status ${l.status}`}>{STATUS_TEXT[l.status]}</span></td>
                  <td className="tnum" data-label="Arrived">{arrivalText(l)}</td>
                  <td data-label="Marked by">{l.method ? METHOD_TEXT[l.method] : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {r.lines.length === 0 && <p className="muted rec-empty">Nothing on these days.</p>}
        </div>
      )}
    </>
  );
}

// ---- Students ------------------------------------------------------------------------------

/** Where the Students tab opens next time the page is shown: set by the timetable's "Show list", used once. */
let wanted: { sectionId?: string; date?: string; registerId?: string } | null = null;
export function openRegisterNext(w: { sectionId?: string; date?: string; registerId?: string }) { wanted = w; }

function StudentsPanel() {
  const [first] = useState(() => ({ current: wanted }));
  useEffect(() => { wanted = null; }, []);
  const [show, setShow] = useState<"registers" | "students">("registers");
  const [range, setRange] = useState(() => (first.current?.date ? { from: first.current.date, to: first.current.date } : presetRange("week")));
  const [stream, setStream] = useState("");
  const [section, setSection] = useState(first.current?.sectionId ?? "");
  const [classes, setClasses] = useState<ClassOption[]>([]);
  const [open, setOpen] = useState<string | null>(first.current?.registerId ?? null);
  const problem = rangeProblem(range.from, range.to, STUDENT_SPAN);
  // A name opens the student's profile, for those who may read the student list.
  const { serverKeys } = useStore();
  const readsStudents = !!serverKeys?.some((k) => k === "students.read" || k === "students.manage");
  const [profile, setProfile] = useState<string | null>(null);
  const [fields, setFields] = useState<StudentField[]>([]);
  useEffect(() => { if (profile) listStudentFields().then(setFields).catch(() => setFields([])); }, [profile]);

  if (open) return <RegisterView id={open} onBack={() => setOpen(null)} />;
  const shownClasses = classesFor(classes, stream);
  const className = classes.find((c) => c.sectionId === section)?.className ?? "";
  return (
    <>
      <div className="segmented rec-switch" role="group" aria-label="Show">
        <button aria-pressed={show === "registers"} onClick={() => setShow("registers")}>Class registers</button>
        <button aria-pressed={show === "students"} onClick={() => setShow("students")}>Each student</button>
      </div>
      <div className="rec-tools">
        <RangePicker from={range.from} to={range.to} max={STUDENT_SPAN} onChange={setRange} />
        <div className="rec-pick">
          <select className="input" aria-label="Stream" value={stream} onChange={(e) => { setStream(e.target.value); setSection(""); }}>
            <option value="">All streams</option>
            {streamsOf(classes).map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
          <select className="input" aria-label="Class" value={section} onChange={(e) => setSection(e.target.value)}>
            <option value="">All classes</option>
            {shownClasses.map((c) => <option key={c.sectionId} value={c.sectionId}>{c.className}</option>)}
          </select>
        </div>
      </div>
      <Problem text={problem} />
      {!problem && show === "registers" && (
        <RegistersList range={range} stream={stream} section={section} onClasses={setClasses} onOpen={setOpen} />
      )}
      {!problem && show === "students" && (
        <>
          <ClassesLoader range={range} known={classes.length > 0} onClasses={setClasses} />
          <PercentTable range={range} section={section} stream={stream} title={className || (stream ? `${stream}, all classes` : "All classes")}
                        onStudent={readsStudents ? setProfile : undefined} />
        </>
      )}
      {profile && (
        <StudentProfilePage studentId={profile} fields={fields} canContacts={!!serverKeys?.includes("students.contacts")} canAttendance
                             onClose={() => setProfile(null)} />
      )}
    </>
  );
}

/** The class list for the filters, when the registers tab has not been opened yet. */
function ClassesLoader({ range, known, onClasses }: { range: { from: string; to: string }; known: boolean; onClasses: (c: ClassOption[]) => void }) {
  const r = useAnswer<RegisterList>(known ? null : `/api/attendance-records/registers?${new URLSearchParams({ ...range, limit: "1" })}`);
  useEffect(() => { if (r.data) onClasses(r.data.classes); }, [r.data, onClasses]);
  return null;
}

const registersUrl = (range: { from: string; to: string }, stream: string, section: string, before?: string, limit = PAGE) => {
  const q = new URLSearchParams({ ...range, limit: String(limit) });
  if (stream) q.set("stream", stream);
  if (section) q.set("section", section);
  if (before) q.set("before", before);
  return `/api/attendance-records/registers?${q}`;
};

/** Every register in the range for the Excel file, 200 at a time, up to 5,000. */
async function allRegisters(range: { from: string; to: string }, stream: string, section: string) {
  const out: RegisterRow[] = [];
  for (;;) {
    const page = await apiRequest<RegisterList>(registersUrl(range, stream, section, out.at(-1)?.id, 200));
    out.push(...page.items);
    if (page.items.length < 200 || out.length >= 5000) return out;
  }
}

function RegistersList({ range, stream, section, onClasses, onOpen }: {
  range: { from: string; to: string }; stream: string; section: string;
  onClasses: (c: ClassOption[]) => void; onOpen: (id: string) => void;
}) {
  const [stale, setStale] = useState(false);
  const list = usePaged<RegisterRow>(async (before) => {
    const page = await apiRequest<RegisterList>(registersUrl(range, stream, section, before));
    onClasses(page.classes);
    return page.items;
  }, [range.from, range.to, stream, section]);
  const fresh = () => { setStale(false); list.reload(); };
  useLive(["class-attendance"], () => (list.items.length <= PAGE ? fresh() : setStale(true)));
  const excel = async () => downloadXlsx(registerListSheets(await allRegisters(range, stream, section)), fileFor("Class registers", range.from, range.to));

  return (
    <>
      <PrintHead what="Class registers" range={rangeText(range.from, range.to)} />
      <div className="rec-tools rec-tools-end"><SaveButtons disabled={list.items.length === 0} onExcel={excel} /></div>
      {stale && <StaleLine what="The registers" onReload={fresh} />}
      <div className="table-wrap">
        <table className="data stacked rec-table rec-regs">
          <thead><tr><th>When</th><th>Class</th><th>Subject</th><th>Teacher</th><th className="num">Present</th><th><span className="sr-only">Open</span></th></tr></thead>
          <tbody>
            {list.items.map((r) => (
              <tr key={r.id}>
                <td className="tnum">{dayText(r.date)} · {r.startsAt}</td>
                <td className="name">{r.className}</td>
                <td>{r.subjectName}</td>
                <td data-label="Teacher">{r.teacherName}</td>
                <td className="num" data-label="Present">{r.present} of {r.total}</td>
                <td className="actions"><button className="btn sm" onClick={() => onOpen(r.id)}>Show list</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <PagedEnd list={list} nothing="No class registers on these days." />
    </>
  );
}

function RegisterView({ id, onBack }: { id: string; onBack: () => void }) {
  const r = useAnswer<Register>(`/api/attendance-records/registers/${encodeURIComponent(id)}`);
  useLive(["class-attendance"], (ids) => { if (!ids?.length || ids.includes(id)) r.reload(); });
  const reg = r.data;
  const lists = reg ? splitRegister(reg.students) : null;
  return (
    <>
      <div className="rec-tools">
        <button className="btn sm" onClick={onBack}>← All registers</button>
        <SaveButtons disabled={!reg} onExcel={() => downloadXlsx(registerSheets(reg!), `${reg!.className} ${reg!.subjectName} ${reg!.date} ${reg!.startsAt.replace(":", "")}`)} />
      </div>
      <Problem text={r.error} />
      {!reg && !r.error && <p className="muted rec-wait">Loading…</p>}
      {reg && lists && (
        <article className="rec-register">
          <PrintHead what="Class register" range={dayText(reg.date)} />
          <header className="rec-reg-head">
            <h2>{reg.className} · {reg.subjectName}</h2>
            <p className="muted">{dayText(reg.date)}, {reg.startsAt}–{reg.endsAt} · {reg.teacherName}</p>
            <p className="rec-reg-count"><strong>{reg.present}</strong> present of {reg.total} · <strong>{reg.total - reg.present}</strong> absent</p>
          </header>
          <div className="rec-two">
            <RollList title="Present" people={lists.present} tone="ok" />
            <RollList title="Absent" people={lists.absent} tone="bad" />
          </div>
        </article>
      )}
    </>
  );
}

function RollList({ title, people, tone }: { title: string; people: Register["students"]; tone: "ok" | "bad" }) {
  return (
    <section className={`rec-roll ${tone}`} aria-label={title}>
      <h3>{title} <span className="muted">{people.length}</span></h3>
      {people.length === 0 ? <p className="muted">Nobody.</p> : (
        <ol>
          {people.map((s) => (
            <li key={s.rollNo}><span className="mono">{s.rollNo}</span><span>{s.name}</span>{s.present && s.markedAt && <span className="muted mono">{clockOf(s.markedAt)}</span>}</li>
          ))}
        </ol>
      )}
    </section>
  );
}

/**
 * Each student's share of classes over the days picked, for one class, one
 * stream or the whole college. Narrowed, cut and sorted on this page only
 * (`percentLines`); the Excel file and the print hold exactly the rows shown.
 */
function PercentTable({ range, section, stream, title, onStudent }: {
  range: { from: string; to: string }; section: string; stream: string; title: string;
  /** Opens the student's profile, when the person may see it. */
  onStudent?: (id: string) => void;
}) {
  const ask = new URLSearchParams(range);
  if (section) ask.set("section", section);
  else if (stream) ask.set("stream", stream);
  const p = useAnswer<StudentPercentages>(`/api/attendance-records/students?${ask}`);
  useLive(["class-attendance"], () => p.reload());
  // Found on this page only: the name typed here is never sent anywhere.
  const [find, setFind] = useState("");
  const [subjectPick, setSubject] = useState("");
  const [underOn, setUnderOn] = useState(false);
  const [under, setUnder] = useState(SHORT_OF);
  const [sort, setSort] = useState<{ by: PercentSort; desc: boolean }>({ by: "roll", desc: false });
  const d = p.data;
  const subject = d && d.subjects.includes(subjectPick) ? subjectPick : "";
  const cut = underOn && under >= 1 && under <= 100 ? Math.round(under) : null;
  const lines = d ? percentLines(d, { find, subject, under: cut, sort: sort.by, desc: sort.desc }) : [];
  const one = Boolean(d?.sectionId);
  const perSubject = one && !subject ? d!.subjects : [];
  const short = d ? percentLines(d, { find: "", subject, under: SHORT_OF, sort: "roll", desc: false }).length : 0;
  const heading = subject ? `${title} · ${subject}` : title;
  const head = (by: PercentSort, label: string, num = false) => {
    const on = sort.by === by;
    return (
      <th className={num ? "num" : undefined} aria-sort={on ? (sort.desc ? "descending" : "ascending") : undefined}>
        <button type="button" className="th-sort" data-on={on || undefined}
                onClick={() => setSort(on ? { by, desc: !sort.desc } : { by, desc: false })}>{label}</button>
      </th>
    );
  };
  return (
    <>
      <PrintHead what={`Attendance · ${heading}${cut !== null ? ` · under ${cut}%` : ""}`} range={rangeText(range.from, range.to)} />
      <div className="rec-tools rec-pct-tools">
        <div className="rec-pick">
          <select className="input" aria-label="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} disabled={!d || d.subjects.length === 0}>
            <option value="">All subjects together</option>
            {d?.subjects.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
          <label className="rec-under">
            <input type="checkbox" checked={underOn} onChange={(e) => setUnderOn(e.target.checked)} />
            <span>Only those under</span>
            <input className="input" type="number" inputMode="numeric" min={1} max={100} aria-label="Percent" value={under}
                   onChange={(e) => { setUnder(Number(e.target.value)); setUnderOn(true); }} />
            <span>%</span>
          </label>
        </div>
        <div className="rec-pick">
          <input className="input rec-find" type="search" placeholder="Find a student" aria-label="Find a student" value={find} onChange={(e) => setFind(e.target.value)} />
          <SaveButtons disabled={lines.length === 0}
                       onExcel={() => downloadXlsx(percentSheets(d!, lines, heading, subject, { under: cut, find }), fileFor(`Attendance ${heading}${cut !== null ? ` under ${cut}%` : ""}`, range.from, range.to))} />
        </div>
      </div>
      <Problem text={p.error} />
      {!d && !p.error && <p className="muted rec-wait">Loading…</p>}
      {d && (
        <>
          {d.students.length > 0 && (
            <p className="muted rec-foot">
              {lines.length === d.students.length ? `${d.students.length} students` : `${lines.length} of ${d.students.length} students shown`}
              {" · "}{short} under {SHORT_OF}%{subject ? ` in ${subject}` : ""} in these days.
            </p>
          )}
          <div className="table-wrap">
            <table className="data rec-table rec-pct">
              <thead>
                <tr>
                  {head("roll", "Roll no.")}{head("name", "Name")}{!one && head("class", "Class")}
                  {head("percent", subject ? `${subject} %` : "Percent", true)}{head("held", "Attended / held", true)}
                  {perSubject.map((s) => <th key={s} className="num">{s}</th>)}
                </tr>
              </thead>
              <tbody>
                {lines.map(({ row: s, attended, held }) => (
                  <tr key={s.studentId}>
                    <td className="mono">{s.rollNo}</td>
                    <td className="name">{onStudent ? <button type="button" className="linklike" onClick={() => onStudent(s.studentId)}>{s.name}</button> : s.name}
                      {s.status !== "ACTIVE" && <> <span className="pill quiet">{STUDENT_STATUS_TEXT[s.status]}</span></>}</td>
                    {!one && <td>{s.className}</td>}
                    <td className={`num${isShort(attended, held) ? " rec-bad" : ""}`}>{percentText(attended, held)}</td>
                    <td className="num">{attended}/{held}</td>
                    {perSubject.map((name, i) => {
                      const b = s.bySubject.find((x) => x.subject === i);
                      return <td key={name} className="num">{b ? `${b.attended}/${b.held}` : "–"}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            {d.students.length === 0 && <p className="muted rec-empty">No registers {one ? "for this class" : "taken"} on these days.</p>}
            {d.students.length > 0 && lines.length === 0 && <p className="muted rec-empty">Nobody matches these filters.</p>}
          </div>
        </>
      )}
    </>
  );
}
