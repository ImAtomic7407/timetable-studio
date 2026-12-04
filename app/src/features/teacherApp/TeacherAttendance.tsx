import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "../../store/store";
import { useLive } from "../../data/api/live";
import { useBackClose } from "../../native";
import { usePaged } from "../admin/usePaged";
import { useTeacher } from "./TeacherApp";
import { serverSession } from "./teacherApi";
import { Icon, SCAN } from "./icons";
import { useRowPhotos } from "./rowPhotos";
import { AWAY_LABEL, AWAY_TEXT } from "./markWindow";
import {
  byDay, classAttendanceApi, countText, csvName, dayLabel, download, editNote, filterLists, initials, presentCsv, split, withMark,
  type Meeting, type MeetingRef, type ScanResult, type Sheet, type SheetClass, type SheetRow, type SheetStudent,
} from "./classAttendance";

// The camera and QR reader load only when a teacher starts marking.
const Scanner = lazy(() => import("./AttendanceScanner").then((m) => ({ default: m.Scanner })));

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const BACK = '<path d="M11 4 6 9l5 5"/>';
const NEXT = '<path d="m7 4 5 5-5 5"/>';
const DOWN = '<path d="M9 3v9M4.5 8 9 12.5 13.5 8M3.5 15.5h11"/>';
const SOUTH = '<path d="M9 3.5v11M4.5 10 9 14.5 13.5 10"/>';
const LOCK = '<rect x="4" y="8" width="10" height="7.5" rx="1.6"/><path d="M6.2 8V6a2.8 2.8 0 0 1 5.6 0v2"/>';

/** A register to show: by id, or a class meeting to open (from Today, with the camera started). */
type Target = { id: string } | { ref: MeetingRef; scan?: boolean };

/**
 * The Attendance tab: the classes the teacher can still mark, and every
 * register they kept, by stream and class. A register lists who was present,
 * then who was absent; marks can be changed by hand for 48 hours after the
 * class. Opened from a Today card it goes straight to that class with the
 * camera on.
 */
export function TeacherAttendance() {
  const { impersonating } = useStore();
  const { attendFor, clearAttend } = useTeacher();
  const on = serverSession() && !impersonating;
  const [target, setTarget] = useState<Target | null>(attendFor ? { ref: attendFor, scan: true } : null);

  useBackClose(!!target, () => setTarget(null));
  useEffect(() => {
    if (attendFor) { setTarget({ ref: attendFor, scan: true }); clearAttend(); }
  }, [attendFor, clearAttend]);

  if (!on) {
    return (
      <div className="tpage"><div className="tpage-in">
        <h1 className="pt">Attendance</h1>
        <div className="t-empty"><b>{impersonating ? "Attendance stays with its teacher" : "Not connected to the college server"}</b>
          {impersonating ? `Only ${impersonating.name} can take and change their classes' attendance.` : "Sign in on the college server to take attendance."}</div>
      </div></div>
    );
  }
  return target
    ? <SheetView target={target} onBack={() => setTarget(null)} />
    : <Classes onOpen={setTarget} />;
}

// ---- The classes still open, then past registers -------------------------------------------

function Classes({ onOpen }: { onOpen: (t: Target) => void }) {
  return (
    <div className="tpage"><div className="tpage-in">
      <h1 className="pt">Attendance</h1>
      <OpenNow onOpen={onOpen} />
      <Registers onOpen={onOpen} />
    </div></div>
  );
}

/** Classes from the last two days that can still be marked: taken or not. */
function OpenNow({ onOpen }: { onOpen: (t: Target) => void }) {
  const [data, setData] = useState<{ today: string; meetings: Meeting[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { setData(await classAttendanceApi.mine(3)); setError(null); } catch (e) { setError(errText(e)); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useLive(["class-attendance", "cover", "timetables"], () => { void load(); });

  const days = useMemo(() => (data ? byDay(data.meetings.filter((m) => m.canOpen)) : []), [data]);
  if (error && !data) return <p className="err" role="alert">{error}</p>;
  if (!data) return <p className="signed">Loading…</p>;
  const awayToday = data.meetings.find((m) => m.date === data.today && (m.away === "not_in" || m.away === "on_leave"))?.away;
  return (
    <section className="ca-block" aria-labelledby="ca-open-h">
      <h2 id="ca-open-h" className="ca-h">Open for marking</h2>
      {days.length === 0
        ? <p className="ca-none">{awayToday ? AWAY_TEXT[awayToday] : "No class to mark right now."}</p>
        : days.map(([date, list]) => (
            <div key={date} className="ca-day">
              <h3>{dayLabel(date, data.today)}<small>{date === data.today ? "" : date.split("-").reverse().join(".")}</small></h3>
              <ul className="tpanel ca-rows">
                {list.map((m) => <MeetingRow key={`${m.period}|${m.classId}`} m={m} onOpen={onOpen} />)}
              </ul>
            </div>
          ))}
    </section>
  );
}

export function MeetingRow({ m, onOpen }: { m: Meeting; onOpen: (t: Target) => void }) {
  const can = !!m.sheet || m.canOpen;
  const pct = m.sheet && m.sheet.total ? m.sheet.present / m.sheet.total : 0;
  return (
    <li>
      <button className="ca-row" disabled={!can}
        onClick={() => onOpen(m.sheet ? { id: m.sheet.id } : { ref: { date: m.date, period: m.period, classId: m.classId } })}>
        <span className="ca-per">P{m.period}</span>
        <span className="ca-what">
          <b>{m.subjectName}</b>
          <small>{m.className} · {m.startsAt}–{m.endsAt}{m.cover ? " · cover" : ""}</small>
        </span>
        {m.sheet
          ? <span className="ca-count"><b>{m.sheet.present}<span>/{m.sheet.total}</span></b><i style={{ ["--p" as string]: pct.toFixed(3) }} /></span>
          : <span className={`ca-not${can ? "" : " gone"}`}>{can ? "Not taken" : m.away ? AWAY_LABEL[m.away] : "Not taken · closed"}</span>}
        {can && <span className="ca-go"><Icon d={NEXT} size={16} /></span>}
      </button>
    </li>
  );
}

/** Every register the teacher kept, newest first, narrowed by stream and class. */
function Registers({ onOpen }: { onOpen: (t: Target) => void }) {
  const [stream, setStream] = useState("");
  const [classId, setClassId] = useState("");
  const [classes, setClasses] = useState<SheetClass[]>([]);
  const list = usePaged<SheetRow>(async (before) => {
    const r = await classAttendanceApi.sheets({ stream, classId, before });
    if (!before) setClasses(r.classes);
    return r.items;
  }, [stream, classId]);
  useLive(["class-attendance"], () => list.reload());

  const lists = filterLists(classes, stream);
  const today = todayIso();
  const days = byDay(list.items);

  return (
    <section className="ca-block" aria-labelledby="ca-reg-h">
      <div className="ca-reg-head">
        <h2 id="ca-reg-h" className="ca-h">Past registers</h2>
        {classes.length > 0 && (
          <div className="ca-filters">
            <label><span>Stream</span>
              <select value={stream} onChange={(e) => { setStream(e.target.value); setClassId(""); }}>
                <option value="">All streams</option>
                {lists.streams.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
            <label><span>Class</span>
              <select value={classId} onChange={(e) => setClassId(e.target.value)}>
                <option value="">All classes</option>
                {lists.classes.map((c) => <option key={c.classId} value={c.classId}>{c.className}</option>)}
              </select>
            </label>
          </div>
        )}
      </div>
      {days.map(([date, rows]) => (
        <div key={date} className="ca-day">
          <h3>{dayLabel(date, today)}<small>{date === today ? "" : date.split("-").reverse().join(".")}</small></h3>
          <ul className="tpanel ca-rows">
            {rows.map((r) => <RegisterRow key={r.id} r={r} onOpen={onOpen} />)}
          </ul>
        </div>
      ))}
      <div className="ca-end" aria-live="polite">
        {list.state === "error" && <p className="err">Could not load the registers. <button className="tb sm" onClick={list.retry}>Try again</button></p>}
        {list.state === "loading" && <p className="signed">Loading…</p>}
        {list.state === "ready" && list.items.length === 0 && (
          <p className="ca-none">{stream || classId ? "No registers for this choice." : "No registers yet. Each class you mark is kept here."}</p>
        )}
        {list.state === "ready" && !list.done && list.capped && <button className="tb sm" onClick={list.more}>Show older</button>}
        {!list.done && !list.capped && list.state !== "error" && <span ref={list.end} className="ca-sentinel" aria-hidden="true" />}
      </div>
    </section>
  );
}

export function RegisterRow({ r, onOpen }: { r: SheetRow; onOpen: (t: Target) => void }) {
  const pct = r.total ? r.present / r.total : 0;
  return (
    <li>
      <button className="ca-row" onClick={() => onOpen({ id: r.id })}>
        <span className="ca-per">P{r.period}</span>
        <span className="ca-what">
          <b>{r.subjectName}</b>
          <small>{r.className} · {r.startsAt}–{r.endsAt}{r.canEdit ? "" : " · closed"}</small>
        </span>
        <span className="ca-count"><b>{r.present}<span>/{r.total}</span></b><i style={{ ["--p" as string]: pct.toFixed(3) }} /></span>
        <span className="ca-go"><Icon d={r.canEdit ? NEXT : LOCK} size={16} /></span>
      </button>
    </li>
  );
}

// ---- One register --------------------------------------------------------------------------

function SheetView({ target, onBack }: { target: Target; onBack: () => void }) {
  const { say } = useTeacher();
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  useBackClose(scanning, () => setScanning(false));
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const listRef = useRef<HTMLDivElement>(null);

  const idRef = useRef<string | null>("id" in target ? target.id : null);
  const wantsScan = useRef("ref" in target && !!target.scan);
  const load = useCallback(async () => {
    try {
      const s = idRef.current ? await classAttendanceApi.get(idRef.current) : await classAttendanceApi.open((target as { ref: MeetingRef }).ref);
      idRef.current = s.id;
      setSheet(s); setError(null);
      // Opened with "Mark attendance": the camera starts by itself while the class is on.
      if (wantsScan.current) { wantsScan.current = false; if (s.canScan) setScanning(true); }
      if (!s.canScan) setScanning(false);
    } catch (e) { setError(errText(e)); }
  }, [target]);
  useEffect(() => { void load(); }, [load]);
  // Another phone of the same teacher, or a change made just now: read it again unless a tap is on its way.
  useLive(["class-attendance"], () => { if (!busy.size) void load(); });

  const toggle = async (studentId: string, present: boolean) => {
    if (!sheet) return;
    const before = sheet;
    setSheet(withMark(sheet, studentId, present));
    setBusy((b) => new Set(b).add(studentId));
    try {
      setSheet(await classAttendanceApi.mark(sheet.id, studentId, present));
    } catch (e) {
      setSheet(before);
      say({ title: "Not changed", body: errText(e) });
      void load();
    } finally {
      setBusy((b) => { const n = new Set(b); n.delete(studentId); return n; });
    }
  };

  const onScanned = useCallback((r: ScanResult) => {
    if (r.result === "marked" && r.student) {
      const id = r.student.studentId;
      setSheet((s) => (s ? withMark(s, id, true, "scan") : s));
    }
  }, []);
  // The class ended while the camera was on: the server says so; read the register again.
  const onClosed = useCallback(() => { setScanning(false); void load(); }, [load]);

  if (error && !sheet) {
    return (
      <div className="tpage"><div className="tpage-in">
        <button className="tb quiet ca-back" onClick={onBack}><Icon d={BACK} size={16} />All classes</button>
        <div className="t-empty"><b>This class’s attendance can’t be opened</b>{error}</div>
      </div></div>
    );
  }
  if (!sheet) return <div className="tpage"><div className="tpage-in"><p className="signed">Opening the class…</p></div></div>;

  const pct = sheet.total ? sheet.present / sheet.total : 0;
  const exportList = async () => {
    try {
      await download(csvName(sheet), presentCsv(sheet));
      say({ title: "Exported", body: `${sheet.present} present students of ${sheet.className}.` });
    } catch (e) {
      say({ title: "Not exported", body: e instanceof Error ? e.message : "The list could not be saved." });
    }
  };
  return (
    <div className="tpage"><div className="tpage-in ca-sheet">
      <button className="tb quiet ca-back" onClick={onBack}><Icon d={BACK} size={16} />All classes</button>
      <header className="ca-head">
        <div>
          <h1 className="pt">{sheet.subjectName}</h1>
          <p className="ca-class"><b>{sheet.className}</b> · {dayLabel(sheet.date, todayIso())} · Period {sheet.period}, {sheet.startsAt}–{sheet.endsAt}</p>
        </div>
        <div className="ca-tally" aria-live="polite">
          <b>{sheet.present}<span>/{sheet.total}</span></b>
          <small>present</small>
          <i style={{ ["--p" as string]: pct.toFixed(3) }} aria-hidden="true" />
        </div>
      </header>

      <div className="ca-acts">
        {sheet.canScan && (
          <button className={`tb${scanning ? "" : " primary"}`} onClick={() => setScanning((s) => !s)} aria-pressed={scanning}>
            <Icon d={SCAN} size={16} />{scanning ? "Stop marking" : "Mark attendance"}
          </button>
        )}
        <button className="tb" onClick={exportList} disabled={!sheet.present}><Icon d={DOWN} size={16} />Export who was present</button>
      </div>

      {scanning && sheet.canScan && (
        <Suspense fallback={<p className="signed">Starting the camera…</p>}>
          <Scanner sheetId={sheet.id} onScanned={onScanned} onClosed={onClosed} />
        </Suspense>
      )}
      {scanning && sheet.canScan && sheet.total > 0 && (
        // The camera keeps reading while the teacher looks at the list or changes a mark.
        <button className="ca-jump" onClick={() => listRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}>
          <span><b>{sheet.present}</b> present · <b>{sheet.total - sheet.present}</b> absent</span>
          <span className="ca-jump-go">See the list<Icon d={SOUTH} size={15} /></span>
        </button>
      )}

      {!sheet.canEdit && <p className="ca-closed"><Icon d={LOCK} size={16} />{editNote(sheet)}</p>}

      {sheet.total === 0
        ? <div className="t-empty"><b>No students in this class yet</b></div>
        : <div ref={listRef} className="ca-listtop">
            <input className="ca-find" type="search" aria-label="Find a student" placeholder="Name or roll no." value={q} onChange={(e) => setQ(e.target.value)} />
            <RegisterLists sheet={sheet} q={q} busy={busy} onToggle={(id, on) => void toggle(id, on)} />
          </div>}
      <p className="ca-foot">{countText(sheet)}.{sheet.canEdit ? ` ${editNote(sheet)}` : ""}</p>
    </div></div>
  );
}

/** The small photo at the start of a register row, or the student's initials. */
export function RowFace({ name, url }: { name: string; url: string | null }) {
  return (
    <span className="ca-thumb" aria-hidden="true">
      {url ? <img src={url} alt="" width={40} height={48} loading="lazy" decoding="async" /> : initials(name)}
    </span>
  );
}

/** Who was present, then who was absent. The switches lock 48 hours after the class. */
export function RegisterLists({ sheet, q, busy, onToggle }: {
  sheet: Sheet; q: string; busy: Set<string>; onToggle: (studentId: string, present: boolean) => void;
}) {
  const { present, absent } = split(sheet.students, q);
  const photos = useRowPhotos(sheet.students);
  const group = (title: string, kind: "in" | "out", rows: SheetStudent[], total: number) => (
    <section className="ca-group" aria-label={title}>
      <h2 className={`ca-gh ${kind}`}>{title}<span>{total}</span></h2>
      {rows.length === 0
        ? <p className="ca-none">{q ? "Nobody matches." : kind === "in" ? "Nobody marked present yet." : "Everyone is present."}</p>
        : <ul className="tpanel ca-list">
            {rows.map((s) => (
              <li key={s.studentId} className={s.present ? "in" : ""}>
                <RowFace name={s.name} url={photos.get(s.studentId) ?? null} />
                <span className="ca-who"><b>{s.name}</b><small>{s.rollNo}{s.how === "scan" ? " · scanned" : s.how === "by_hand" ? " · by hand" : ""}</small>{s.phone && <a className="ca-tel" href={`tel:${s.phone}`}>{s.phone}</a>}</span>
                <label className={`ca-mark${sheet.canEdit ? "" : " off"}`}>
                  <span>{s.present ? "Present" : "Absent"}</span>
                  <input type="checkbox" className="sw" checked={s.present} disabled={!sheet.canEdit || busy.has(s.studentId)}
                    aria-label={`${s.name} present`} onChange={(e) => onToggle(s.studentId, e.target.checked)} />
                </label>
              </li>
            ))}
          </ul>}
    </section>
  );
  return <>
    {group("Present", "in", present, sheet.present)}
    {group("Absent", "out", absent, sheet.total - sheet.present)}
  </>;
}

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
