import { useCallback, useEffect, useMemo, useRef, useState, type Ref } from "react";
import { createPortal } from "react-dom";
import { durationText, monthName, monthOf } from "@core";
import { LibraryPart } from "../library/LibraryPart";
import { todayLocal } from "../library/library";
import { useLibraryCard, type LibraryView } from "../library/useLibraryCard";
import { ApiError, apiRequest } from "../../data/api/apiClient";
import { useLive } from "../../data/api/live";
import { studentPhoto, studentProfile, type Student, type StudentProfile } from "../../data/api/students";
import type { StudentField } from "../../data/api/studentFields";
import { useBackClose } from "../../native/back";
import { Icon } from "../../ui/Icon";
import { Tabs, tabIds } from "../../ui/Tabs";
import { percentText, rangeText, SHORT_OF } from "../records/records";
import { stateText } from "./classes";
import { ATTENDANCE_VIEWS, attendanceLines, clubRows, detailRows, placementLine, type AttendanceView, type StudentAttendance } from "./profile";
import { activeSection, profileSections, sectionDomId, type SectionId } from "./sections";
import "./profilePage.css";

type PageProps = {
  studentId: string;
  fields: StudentField[];
  canContacts: boolean;
  canAttendance: boolean;
  /** Given when the reader may change the student: opens the usual forms. */
  onEdit?: (s: Student) => void;
  onStatus?: (s: Student) => void;
  onClose: () => void;
};

/**
 * One student on one scrolling page, drawn over the page it was opened from
 * (a row of the student list, a name in attendance records, a scanned card,
 * search): photo and name, a bar of parts that follows the scroll, a short
 * overview, then attendance, library hours, details, clubs and classes. The
 * server decides what each reader sees: contacts, photo and private fields
 * only with `students.contacts`; attendance only with `attendance.records`;
 * library hours only with `library.desk` or `library.hours`.
 */
export function StudentProfilePage({ studentId, fields, canContacts, canAttendance, onEdit, onStatus, onClose }: PageProps) {
  const [p, setP] = useState<StudentProfile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [att, setAtt] = useState<StudentAttendance | null>(null);
  const [attError, setAttError] = useState<string | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [view, setView] = useState<AttendanceView>("week");
  const [active, setActive] = useState<string>("overview");
  const [giveRequest, setGiveRequest] = useState(0);
  const library = useLibraryCard(studentId);

  const load = useCallback(() => {
    studentProfile(studentId).then((r) => { setP(r); setError(null); })
      .catch((e) => setError(e instanceof ApiError && e.status === 404 ? "This student is no longer on the list." : "Could not load this student."));
  }, [studentId]);
  const loadAttendance = useCallback(() => {
    if (!canAttendance) return;
    apiRequest<StudentAttendance>(`/api/attendance-records/students/${encodeURIComponent(studentId)}`)
      .then((r) => { setAtt(r); setAttError(null); })
      .catch(() => setAttError("Could not load attendance."));
  }, [studentId, canAttendance]);
  useEffect(load, [load]);
  useEffect(loadAttendance, [loadAttendance]);
  useLive(["students"], load);
  useLive(["class-attendance"], loadAttendance);

  const hasPhoto = p?.hasPhoto === true;
  useEffect(() => {
    if (!hasPhoto) return;
    let url: string | null = null;
    let gone = false;
    studentPhoto(studentId).then((b) => { if (!gone) { url = URL.createObjectURL(b); setPhoto(url); } }).catch(() => {});
    return () => { gone = true; if (url) URL.revokeObjectURL(url); setPhoto(null); };
  }, [studentId, hasPhoto]);

  // Drawn inside the office's page area, so the sidebar and top bar stay; the page behind is out of reach.
  const host = useMemo(() => document.querySelector<HTMLElement>("main.main") ?? document.body, []);
  const layer = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const jumping = useRef<number | null>(null);
  const frame = useRef<number | null>(null);

  useBackClose(true, onClose);
  useEffect(() => {
    // Esc closes the page, but not while a dialog (a form, a scanner) is open over it.
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.querySelector('[aria-modal="true"]')) onClose(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const behind = [...host.children].filter((c): c is HTMLElement => c instanceof HTMLElement && c !== layer.current && !c.inert);
    for (const el of behind) el.inert = true;
    layer.current?.focus({ preventScroll: true });
    return () => {
      for (const el of behind) el.inert = false;
      if (jumping.current) clearTimeout(jumping.current);
      if (frame.current) cancelAnimationFrame(frame.current);
      before?.focus({ preventScroll: true });
    };
  }, [host]);
  const loaded = p !== null;
  useEffect(() => { if (loaded) heading.current?.focus({ preventScroll: true }); }, [loaded]);

  const spy = () => {
    if (jumping.current || frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      const el = layer.current;
      if (!el) return;
      const bar = el.querySelector(".spp-bar")?.getBoundingClientRect().height ?? 0;
      const base = el.getBoundingClientRect().top - el.scrollTop;
      const tops = [...el.querySelectorAll<HTMLElement>("[data-spp-section]")]
        .map((s) => ({ id: s.dataset.sppSection ?? "", top: s.getBoundingClientRect().top - base }));
      const atEnd = el.scrollTop > 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 2;
      setActive(activeSection(tops, el.scrollTop + bar + 12, atEnd));
    });
  };
  const jump = (id: SectionId) => {
    const target = layer.current?.querySelector<HTMLElement>(`#${sectionDomId(id)}`);
    if (!target) return;
    setActive(id);
    const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (jumping.current) clearTimeout(jumping.current);
    jumping.current = window.setTimeout(() => { jumping.current = null; }, smooth ? 700 : 60);
    if (id === "overview") layer.current?.scrollTo({ top: 0, behavior: smooth ? "smooth" : "auto" });
    else target.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "start" });
  };

  const s = p?.student;
  const mayGive = !!(library?.canGive && library.card);
  const actions = s && (onEdit || onStatus || mayGive) ? {
    onEdit: onEdit ? () => onEdit(s) : undefined,
    onStatus: onStatus ? () => onStatus(s) : undefined,
    onGiveHours: mayGive ? () => { setGiveRequest((n) => n + 1); jump("library"); } : undefined,
  } : undefined;

  return createPortal(
    <div className={`spp-layer${host === document.body ? " is-whole" : ""}`} ref={layer} onScroll={spy}
         role="region" aria-label={s ? `${s.name}, student` : "Student"} tabIndex={-1}>
      {error || !p ? (
        <div className="spp">
          <div className="spp-bar"><BackButton onBack={onClose} /></div>
          <div className="spp-wrap">{error ? <div className="note bad" role="alert">{error}</div> : <p className="muted">Loading…</p>}</div>
        </div>
      ) : (
        <ProfileView p={p} photo={photo} fields={fields} canContacts={canContacts}
                     attendance={canAttendance ? { data: att, error: attError } : null} view={view} onView={setView}
                     library={library} giveRequest={giveRequest} actions={actions}
                     active={active} onJump={jump} onBack={onClose} headingRef={heading} />
      )}
    </div>,
    host,
  );
}

function BackButton({ onBack }: { onBack: () => void }) {
  return (
    <button type="button" className="btn ghost spp-back" onClick={onBack}>
      <Icon name="chevron" size={16} /><span>Back</span>
    </button>
  );
}

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("");

/** What the page shows, from data already loaded: plain so it can be checked as HTML. */
export function ProfileView({
  p, photo, fields, canContacts, attendance, view, onView, library = null, today = todayLocal(), giveRequest = 0,
  actions, active = "overview", onJump = () => {}, onBack, headingRef,
}: {
  p: StudentProfile;
  photo: string | null;
  fields: StudentField[];
  canContacts: boolean;
  /** Null when the reader may not see attendance. */
  attendance: { data: StudentAttendance | null; error: string | null } | null;
  view: AttendanceView;
  onView: (v: AttendanceView) => void;
  /** Library hours; null for a reader without library.desk or library.hours. */
  library?: LibraryView | null;
  /** "YYYY-MM-DD", this device's date: which month of library hours is this one. */
  today?: string;
  giveRequest?: number;
  /** What this reader may do with the student; none, and the header has no buttons. */
  actions?: { onEdit?: () => void; onStatus?: () => void; onGiveHours?: () => void };
  active?: string;
  onJump?: (id: SectionId) => void;
  onBack?: () => void;
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  const s = p.student;
  const details = detailRows(fields, s, canContacts);
  const clubs = clubRows(fields, s, canContacts);
  const sections = profileSections({ attendance: !!attendance, library: !!library, clubs: clubs.length > 0 });
  const has = (id: SectionId) => sections.some((x) => x.id === id);
  const state = stateText(s.status, s.statusOn, true);
  const className = s.className ?? `${s.streamCode} ${s.year} ${s.section}`;
  const part = (id: SectionId) => ({ id: sectionDomId(id), "data-spp-section": id });

  return (
    <div className="spp">
      <header className="spp-head">
        <div className="spp-photo">
          {photo ? <img src={photo} alt={`Photo of ${s.name}`} /> : <span aria-hidden="true">{initials(s.name)}</span>}
        </div>
        <div className="spp-who">
          <h1 className="spp-name" ref={headingRef} tabIndex={-1}>{s.name}</h1>
          <p className="spp-line"><span className="mono">{s.rollNo}</span><span aria-hidden="true"> · </span>{className}</p>
          <p className="spp-chips">
            <span className={s.status === "ACTIVE" ? "pill quiet" : "pill warn"}>{state}</span>
            <span className="pill quiet">{s.account ? "Has a sign-in" : "No sign-in yet"}</span>
          </p>
          {s.status !== "ACTIVE" && s.statusReason && <p className="spp-reason">{s.statusReason}</p>}
        </div>
        {actions && (actions.onEdit || actions.onStatus || (actions.onGiveHours && library?.canGive)) && (
          <div className="spp-actions">
            {actions.onGiveHours && library?.canGive && library.card && <button type="button" className="btn" onClick={actions.onGiveHours}>Add library hours</button>}
            {actions.onStatus && <button type="button" className="btn" onClick={actions.onStatus}>{s.status === "ACTIVE" ? "Change status…" : "Bring back…"}</button>}
            {actions.onEdit && <button type="button" className="btn primary" onClick={actions.onEdit}>Edit</button>}
          </div>
        )}
      </header>

      <div className="spp-bar">
        {onBack && <BackButton onBack={onBack} />}
        <nav className="spp-nav x-scroll" aria-label="Parts of this page">
          {sections.map((x) => (
            <button key={x.id} type="button" aria-current={active === x.id ? "true" : undefined} onClick={() => onJump(x.id)}>{x.label}</button>
          ))}
        </nav>
      </div>

      <div className="spp-wrap">
        <section className="spp-overview" {...part("overview")} aria-labelledby="sp-overview">
          <h2 id="sp-overview" className="sr-only">Overview</h2>
          <Glance p={p} attendance={attendance?.data ?? null} showAttendance={!!attendance} library={library} today={today}
                  clubs={clubs} has={has} onJump={onJump} />
        </section>

        <div className="spp-pair">
          {attendance && <AttendancePart a={attendance.data} error={attendance.error} view={view} onView={onView} part={part("attendance")} />}
          {library && (
            <section className="sp-part" {...part("library")} aria-labelledby="sp-library">
              <h2 id="sp-library" className="spp-h">Library hours</h2>
              {library.error ? <p className="muted">Could not load library hours.</p>
                : !library.card ? <p className="muted">Loading…</p>
                : <LibraryPart card={library.card} today={today} canGive={library.canGive} canFix={library.canFix}
                               onGive={library.onGive} onFix={library.onFix} giveRequest={giveRequest} />}
            </section>
          )}
        </div>

        <div className="spp-pair">
          <section className="sp-part" {...part("details")} aria-labelledby="sp-details">
            <h2 id="sp-details" className="spp-h">Details</h2>
            {details.length === 0 ? <p className="muted">Nothing filled in yet.</p> : (
              <dl className="kv">
                {details.map((d) => (
                  <div key={d.id}><dt>{d.label}</dt><dd className={d.several ? "sp-address" : undefined}>{d.text}</dd></div>
                ))}
              </dl>
            )}
          </section>

          <div className="spp-stack">
            {clubs.length > 0 && (
              <section className="sp-part" {...part("clubs")} aria-labelledby="sp-clubs">
                <h2 id="sp-clubs" className="spp-h">Clubs</h2>
                {clubs.map((c) => (
                  <div key={c.id} className="spp-club-list">
                    {clubs.length > 1 && <h3 className="spp-sub">{c.label}</h3>}
                    <ul className="spp-clubs" aria-label={c.label}>
                      {c.clubs.map((k) => (
                        <li key={k.name} className={k.waiting ? "pill quiet" : "pill fixed"}>{k.waiting ? `Waiting: ${k.name}` : k.name}</li>
                      ))}
                    </ul>
                  </div>
                ))}
              </section>
            )}

            <section className="sp-part" {...part("classes")} aria-labelledby="sp-classes">
              <h2 id="sp-classes" className="spp-h">Classes</h2>
              {p.placements.length === 0 ? <p className="muted">No class history yet.</p> : (
                <ol className="sp-history">
                  {p.placements.map((pl, i) => {
                    const l = placementLine(pl);
                    return <li key={i}><b>{l.className}</b><span className="muted">{l.when}{l.ended && ` · ${l.ended}`}</span></li>;
                  })}
                </ol>
              )}
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}

/** The overview: one line of figures, each a way into its part. */
function Glance({ p, attendance, showAttendance, library, today, clubs, has, onJump }: {
  p: StudentProfile;
  attendance: StudentAttendance | null;
  showAttendance: boolean;
  library: LibraryView | null;
  today: string;
  clubs: ReturnType<typeof clubRows>;
  has: (id: SectionId) => boolean;
  onJump: (id: SectionId) => void;
}) {
  const s = p.student;
  const items: { id: SectionId; label: string; value: string; sub: string; warn?: boolean }[] = [];
  if (showAttendance) {
    const a = attendance;
    items.push(!a ? { id: "attendance", label: "Attendance", value: "…", sub: "Loading" }
      : a.held === 0 ? { id: "attendance", label: "Attendance", value: "None", sub: "No class registers yet" }
      : { id: "attendance", label: "Attendance", value: percentText(a.attended, a.held), sub: `${a.attended} of ${a.held} classes`,
          warn: (a.attended / a.held) * 100 < SHORT_OF });
  }
  if (library) {
    const month = monthOf(today);
    const now = library.card?.months.find((m) => m.month === month) ?? null;
    items.push(!library.card ? { id: "library", label: "Library", value: "…", sub: library.error ? "Could not load" : "Loading" }
      : !now ? { id: "library", label: "Library", value: "None", sub: `No hours for ${monthName(month)}` }
      : { id: "library", label: "Library", value: now.left ? durationText(now.left) : "All done", sub: now.left ? `left of ${durationText(now.owed)} this month` : `${durationText(now.owed)} this month` });
  }
  const inClubs = clubs.reduce((n, c) => n + c.clubs.filter((k) => !k.waiting).length, 0);
  const waiting = clubs.reduce((n, c) => n + c.clubs.filter((k) => k.waiting).length, 0);
  items.push({ id: "clubs", label: "Clubs", value: inClubs ? String(inClubs) : "None", sub: waiting ? `${waiting} waiting` : inClubs === 1 ? "club" : inClubs ? "clubs" : "Not in a club" });
  items.push({ id: "classes", label: "Joined", value: String(s.admissionYear), sub: `Year ${s.year} · ${s.stream}` });

  return (
    <ul className="spp-glance">
      {items.map((it) => {
        const body = (
          <>
            <span className="spp-g-label">{it.label}</span>
            <b className={it.warn ? "is-short" : undefined}>{it.value}</b>
            <span className="spp-g-sub">{it.sub}</span>
          </>
        );
        return <li key={it.id}>{has(it.id) ? <button type="button" onClick={() => onJump(it.id)}>{body}</button> : <div>{body}</div>}</li>;
      })}
    </ul>
  );
}

function AttendancePart({ a, error, view, onView, part }: {
  a: StudentAttendance | null; error: string | null; view: AttendanceView; onView: (v: AttendanceView) => void;
  part: { id: string; "data-spp-section": string };
}) {
  const ids = tabIds("sp-att", view);
  const lines = a ? attendanceLines(a, view) : [];
  return (
    <section className="sp-part" {...part} aria-labelledby="sp-att-h">
      <div className="sp-att-top">
        <h2 id="sp-att-h" className="spp-h">Attendance</h2>
        {a && (
          <p className="sp-overall">
            <b className={a.held > 0 && (a.attended / a.held) * 100 < SHORT_OF ? "is-short" : undefined}>{percentText(a.attended, a.held)}</b>
            <span className="muted"> {a.attended} of {a.held} classes · {rangeText(a.from, a.to)}</span>
          </p>
        )}
      </div>
      {error ? <div className="note bad" role="alert">{error}</div> : !a ? <p className="muted">Loading…</p> : a.held === 0 ? (
        <p className="muted">No class registers for them yet.</p>
      ) : (
        <>
          <Tabs id="sp-att" label="Attendance by" tabs={ATTENDANCE_VIEWS} value={view} onChange={onView} />
          <ul className="sp-lines" role="tabpanel" id={ids.panel} aria-labelledby={ids.tab}>
            {lines.map((l) => (
              <li key={l.key} className={l.short ? "is-short" : undefined}>
                <span className="sp-line-label">{l.label}</span>
                <span className="sp-bar" aria-hidden="true"><i style={{ width: `${l.percent ?? 0}%` }} /></span>
                <span className="sp-line-pct">{percentText(l.attended, l.held)}</span>
                <span className="sp-line-count muted">{l.attended}/{l.held}</span>
              </li>
            ))}
          </ul>
          <p className="ctl-hint">Under {SHORT_OF}% is marked. Only weeks and months with classes are listed.</p>
        </>
      )}
    </section>
  );
}
