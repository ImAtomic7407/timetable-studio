import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useStore } from "../../store/store";
import { getAuthPort, isBackendDomain } from "../../data/domains/registry";
import { ApiError } from "../../data/api/apiClient";
import { Icon } from "../../ui/Icon";
import { useQrScanner } from "../auth/useQrScanner";
import { CameraSwitch } from "../auth/CameraSwitch";
import { softPing, unlockSound } from "./ping";
import { useDeskFace, type DeskFaceView } from "../face/useDeskFace";
import { encodeTemplate } from "../face/deviceKey";
import { onThisComputer } from "../face/computer";
import {
  attendanceApi, clock, STATUS_LABEL,
  type AttendanceDay, type AttendanceTeacher, type DeskMarking, type NeedsCover, type ScanResult, type TeacherStatus,
} from "./attendanceApi";
import { scanLine } from "./deskResult";
import { useLive } from "../../data/api/live";
import { Person } from "../../shell/Person";

/** How often the page asks the server again while it is open. */
const REFRESH_MS = 60_000;
/** The same card held in front of the camera is one scan, not one a frame. */
const SAME_CARD_MS = 4000;

type Flash =
  | { kind: "marked" | "already" | "test"; name: string; line: string; at: number }
  | { kind: "refused"; name: string; line: string; at: number };

type StatusFilter = "all" | "not_in" | "in" | "on_leave";

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

const longDate = (date: string) => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
};

/**
 * Teacher attendance. The registrar opens it at the entrance, presses Mark,
 * and teachers show their card to the laptop camera. A teacher is absent until
 * they are marked — there is no closing time — and every class of a teacher
 * who is not in is listed as needing cover.
 */
export function AttendancePage() {
  const { setRoute } = useStore();
  if (!isBackendDomain("auth")) {
    return (
      <div className="page scroll">
        <h1>Teacher attendance</h1>
        <p className="lede">Sign in on the college server to see this.</p>
      </div>
    );
  }
  return <Attendance goToCover={() => setRoute("substitutions")} />;
}

function Attendance({ goToCover }: { goToCover: () => void }) {
  const [day, setDay] = useState<AttendanceDay | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [marking, setMarking] = useState(false);
  const [flash, setFlash] = useState<Flash | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  /** Face reading on this server: whether it is on, and which model the faces were saved with. */
  const [faceInfo, setFaceInfo] = useState<{ available: boolean; modelVersion: string } | null>(null);
  useEffect(() => {
    getAuthPort().faceInfo().then(setFaceInfo, () => setFaceInfo(null));
  }, []);

  /**
   * The page is the scrolling box, and every answer from the server replaces the
   * whole list inside it. Marking someone in takes their classes out of "needing
   * cover" at the foot of the page, so the page gets shorter — and a browser that
   * is scrolled past the new bottom slides the reader back up, usually to the top.
   * Remember where they were just before the list changes and put them back.
   */
  const pageRef = useRef<HTMLDivElement>(null);
  const keepAt = useRef<number | null>(null);

  const applyDay = useCallback((next: AttendanceDay) => {
    keepAt.current = pageRef.current?.scrollTop ?? null;
    setDay(next);
  }, []);

  useLayoutEffect(() => {
    const el = pageRef.current;
    if (el && keepAt.current !== null) el.scrollTop = keepAt.current;
    keepAt.current = null;
  }, [day]);

  const refresh = useCallback(async () => {
    try {
      applyDay(await attendanceApi.day());
      setLoadError(null);
    } catch (err) {
      setLoadError(message(err));
    }
  }, [applyDay]);

  useEffect(() => {
    void refresh();
    // Changes arrive over the live line; this slow tick only moves the clock on (late, over).
    const id = window.setInterval(() => void refresh(), REFRESH_MS);
    return () => window.clearInterval(id);
  }, [refresh]);
  useLive(["attendance", "leave", "cover", "timetables"], () => void refresh());

  // A flash says one thing about one card, then the desk goes back to waiting.
  useEffect(() => {
    if (!flash) return;
    const id = window.setTimeout(() => setFlash(null), flash.kind === "refused" ? 7000 : 5000);
    return () => window.clearTimeout(id);
  }, [flash]);

  const showResult = useCallback((r: ScanResult) => {
    if (r.outcome === "marked") softPing();
    setFlash({
      kind: r.outcome,
      name: r.teacher.name,
      line: scanLine(r),
      at: Date.now(),
    });
  }, []);

  const lastCard = useRef<{ code: string; t: number } | null>(null);
  const resumeRef = useRef<() => void>(() => {});

  const takeCard = useCallback(async (raw: string) => {
    const code = raw.trim();
    const seen = lastCard.current;
    if (!code || (seen && seen.code === code && Date.now() - seen.t < SAME_CARD_MS)) {
      resumeRef.current();
      return;
    }
    lastCard.current = { code, t: Date.now() };
    try {
      showResult(await attendanceApi.scan(code));
      void refresh();
    } catch (err) {
      setFlash({
        kind: "refused",
        name: "Not marked",
        line: err instanceof ApiError ? err.message : `Could not reach the server: ${message(err)}`,
        at: Date.now(),
      });
    } finally {
      // A short breath before the camera reads again, so one card is one scan.
      window.setTimeout(() => resumeRef.current(), 900);
    }
  }, [refresh, showResult]);

  const { videoRef, status: camera, errorMessage: cameraError, startCamera, resume, canSwitch, switching, switchCamera } = useQrScanner(
    (code) => void takeCard(code),
    marking,
  );
  resumeRef.current = resume;

  const deskMarking: DeskMarking = day?.deskMarking ?? "card_or_face";
  // Faces need the face reader on the server and a computer's processor; a phone at the desk reads cards.
  const facesOn = deskMarking !== "card" && !!faceInfo?.available && onThisComputer();
  const cardsOn = deskMarking !== "face";

  const takeFace = useCallback(async (reads: Float32Array[]) => {
    if (!faceInfo) return false;
    try {
      const r = await attendanceApi.face({ modelVersion: faceInfo.modelVersion, dtype: "f32", templates: reads.map(encodeTemplate) });
      showResult(r);
      void refresh();
      return true;
    } catch (err) {
      setFlash({
        kind: "refused",
        name: "Not marked",
        line: err instanceof ApiError ? err.message : `Could not reach the server: ${message(err)}`,
        at: Date.now(),
      });
      return false;
    }
  }, [faceInfo, showResult, refresh]);

  const face = useDeskFace({ videoRef, wanted: marking && facesOn, live: camera === "active", onReads: takeFace });

  const toggleMarking = () => {
    if (marking) {
      setMarking(false);
      return;
    }
    unlockSound();
    setMarking(true);
    void startCamera();
  };

  const handMark = async (teacherKey: string, status?: TeacherStatus) => {
    setBusyKey(teacherKey);
    try {
      applyDay(await attendanceApi.mark({ teacherKey, status }));
    } catch (err) {
      setFlash({ kind: "refused", name: "Not changed", line: message(err), at: Date.now() });
    } finally {
      setBusyKey(null);
    }
  };

  if (!day) {
    return (
      <div className="page scroll">
        <h1>Teacher attendance</h1>
        <p className="lede">{loadError ? `The attendance list did not load: ${loadError}` : "Loading today's list…"}</p>
        {loadError && <button className="btn" onClick={() => void refresh()}>Try again</button>}
      </div>
    );
  }

  const inToday = day.counts.on_time + day.counts.late + day.counts.half_day;
  const toCome = day.needsCover.filter((c) => !c.started);

  return (
    <div className="page scroll att-page" ref={pageRef}>
      <div className="page-head">
        <div>
          <h1>Teacher attendance</h1>
          <p className="lede">
            {longDate(day.date)}
            {day.timetable ? <> · following <strong>{day.timetable.name}</strong></> : null}
            {loadError && <span className="att-stale"> · Not updating — {loadError}</span>}
          </p>
        </div>
      </div>

      {!day.timetable && (
        <p className="note warn">
          No timetable is published, so there is no list of teachers yet. Publish one from Saved timetables.
        </p>
      )}
      {day.timetable && !day.weekday && (
        <p className="note warn">Sunday — no classes today. Arrivals can still be marked.</p>
      )}

      <div className="att">
        <section className="panel att-desk" aria-label="Marking desk">
          <div className={`att-cam${marking ? " on" : ""}${flash ? ` flash-${flash.kind}` : ""}`}>
            <video ref={videoRef} playsInline muted autoPlay data-live={camera === "active"} />
            {camera !== "active" && (
              <div className="att-cam-idle">
                <Icon name="scan" size={30} />
                <span>{cameraLine(marking, camera, cameraError)}</span>
              </div>
            )}
            {camera === "active" && <div className={`att-cam-frame${flash ? " quiet" : ""}`} aria-hidden="true" />}
            {camera === "active" && facesOn && <FaceLine view={face} />}
          </div>
          <CameraSwitch status={camera} canSwitch={canSwitch} switching={switching} onSwitch={() => void switchCamera()} />

          <button className={`btn att-mark${marking ? " live" : " primary"}`} onClick={toggleMarking}
                  aria-pressed={marking}>
            {marking ? <><span className="att-live-dot" aria-hidden="true" />Marking…</> : <><Icon name="scan" />Mark</>}
          </button>
          <p className="att-desk-hint">
            {marking ? "Press again to stop the camera." : `Starts the camera. ${deskLine(cardsOn, facesOn)}`}
          </p>
          {faceInfo?.available && <DeskMarkingChoice value={deskMarking} onSaved={() => void refresh()} />}

          <div className="att-result" aria-live="polite">
            {flash ? (
              <div key={flash.at} className={`att-flash ${flash.kind}`}>
                <span className="att-flash-mark" aria-hidden="true">
                  <Icon name={flash.kind === "refused" ? "alert" : "check"} size={18} />
                </span>
                <div>
                  <div className="att-flash-name">{flash.name}</div>
                  <div className="att-flash-line">{flash.line}</div>
                </div>
              </div>
            ) : (
              <div className="att-flash idle">
                <div className="att-flash-line">
                  {marking ? "Waiting for the next teacher." : "The last person marked will show here."}
                </div>
              </div>
            )}
          </div>

          {cardsOn && <CodeEntry onCode={(c) => void takeCard(c)} />}
          <TimesEditor day={day} onSaved={applyDay} />
        </section>

        <div className="att-register">
          <dl className="panel live-figs att-figs">
            <div>
              <dt>In today</dt>
              <dd>{inToday}<small>/{day.counts.total}</small></dd>
            </div>
            <div>
              <dt>Not in yet</dt>
              <dd className={day.counts.not_in ? "warn" : "ok"}>{day.counts.not_in}</dd>
            </div>
            <div>
              <dt>Classes to cover</dt>
              <dd className={toCome.length ? "bad" : ""}>{toCome.length}</dd>
            </div>
          </dl>
          <p className="att-fig-note">
            {day.counts.late} late · {day.counts.half_day} half day · {day.counts.on_leave} on leave
            {day.times.changedForDay && <> · today's times were changed</>}
          </p>

          <Register day={day} busyKey={busyKey} onMark={handMark} />
        </div>
      </div>

      <CoverList items={day.needsCover} onArrange={goToCover} />
    </div>
  );
}

function deskLine(cards: boolean, faces: boolean) {
  if (cards && faces) return "Teachers show their card, or look into the box, to be marked in.";
  if (faces) return "Teachers look into the box to be marked in.";
  return "Teachers show their card to be marked in.";
}

/** One line over the foot of the picture: what the face reader wants, or that it is getting ready. */
export function FaceLine({ view }: { view: DeskFaceView }) {
  if (view.stage === "off") return null;
  let text: string;
  if (view.stage === "loading") {
    const pct = view.progress && view.progress.fraction < 1 ? ` ${Math.round(view.progress.fraction * 100)}%` : "";
    text = view.firstTime
      ? `Getting the face reader ready${pct}. A one-off download on this computer; cards work meanwhile.`
      : "Getting the face reader ready…";
  } else if (view.stage === "failed") {
    text = `Faces are not being read: ${view.message}. Cards still work.`;
  } else {
    text = view.hint;
  }
  return <div className={`att-face-line ${view.stage}`} role="status">{text}</div>;
}

const DESK_CHOICES: { value: DeskMarking; label: string }[] = [
  { value: "card_or_face", label: "Card or face" },
  { value: "card", label: "Card" },
  { value: "face", label: "Face" },
];

/** How the college marks teachers at the desk. One tap; marking by hand from the list always works. */
export function DeskMarkingChoice({ value, onSaved }: { value: DeskMarking; onSaved: () => void }) {
  const [saving, setSaving] = useState<DeskMarking | null>(null);
  const [error, setError] = useState<string | null>(null);
  const choose = async (next: DeskMarking) => {
    if (next === value || saving) return;
    setSaving(next);
    setError(null);
    try {
      await attendanceApi.deskMarking(next);
      onSaved();
    } catch (err) {
      setError(message(err));
    } finally {
      setSaving(null);
    }
  };
  return (
    <div className="att-ways">
      <span className="att-label" id="att-ways-label">Teachers are marked by</span>
      <div className="segmented full" role="group" aria-labelledby="att-ways-label">
        {DESK_CHOICES.map((c) => (
          <button key={c.value} aria-pressed={(saving ?? value) === c.value} disabled={!!saving} onClick={() => void choose(c.value)}>
            {c.label}
          </button>
        ))}
      </div>
      {error && <p className="att-ways-error">{error}</p>}
    </div>
  );
}

function cameraLine(marking: boolean, camera: string, error: string | null) {
  if (!marking) return "Camera off";
  if (camera === "starting") return "Starting the camera…";
  if (camera === "denied") return "The browser was refused the camera. Allow it in the address bar, then press Mark again.";
  if (camera === "insecure") return "The camera only works on a secure address (https or localhost).";
  if (camera === "unavailable") return "No camera found on this laptop. Card codes can still be typed below.";
  if (camera === "error") return error ?? "The camera stopped. Press Mark again.";
  return "Camera off";
}

/** For a card that will not scan, or a USB scanner that types the code. */
function CodeEntry({ onCode }: { onCode: (code: string) => void }) {
  const [value, setValue] = useState("");
  return (
    <form
      className="att-code"
      onSubmit={(e) => {
        e.preventDefault();
        if (value.trim()) onCode(value);
        setValue("");
      }}
    >
      <label className="att-label" htmlFor="att-code">Card code</label>
      <div className="att-code-row">
        <input id="att-code" className="input mono" value={value} autoComplete="off" spellCheck={false}
               placeholder="XXXX-XXXX-XXXX" onChange={(e) => setValue(e.target.value)} />
        <button className="btn" type="submit" disabled={!value.trim()}>Mark in</button>
      </div>
    </form>
  );
}

/** When on time ends and a half day begins — for today, or from now on. */
function TimesEditor({ day, onSaved }: { day: AttendanceDay; onSaved: (d: AttendanceDay) => void }) {
  const [open, setOpen] = useState(false);
  const [onTime, setOnTime] = useState(day.times.onTimeUntil);
  const [halfDay, setHalfDay] = useState(day.times.halfDayAfter);
  const [scope, setScope] = useState<"today" | "always">("today");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const start = () => {
    setOnTime(day.times.onTimeUntil);
    setHalfDay(day.times.halfDayAfter);
    setScope("today");
    setError(null);
    setOpen(true);
  };

  const save = async (reset = false) => {
    setSaving(true);
    try {
      onSaved(await attendanceApi.times(
        reset ? { date: day.date, reset: true }
          : { onTimeUntil: onTime, halfDayAfter: halfDay, ...(scope === "today" ? { date: day.date } : {}) },
      ));
      setOpen(false);
    } catch (err) {
      setError(message(err));
    } finally {
      setSaving(false);
    }
  };

  if (!open) {
    return (
      <div className="att-times">
        <dl className="kv">
          <div><dt>On time until</dt><dd className="mono">{day.times.onTimeUntil}</dd></div>
          <div><dt>Half day after</dt><dd className="mono">{day.times.halfDayAfter}</dd></div>
        </dl>
        <div className="att-times-foot">
          <span>{day.times.changedForDay ? "Changed for today only" : "The usual times"}</span>
          <button className="btn ghost sm" onClick={start}>Change</button>
        </div>
      </div>
    );
  }

  return (
    <div className="att-times editing">
      <div className="att-times-fields">
        <label>
          <span className="att-label">On time until</span>
          <input type="time" className="input mono" value={onTime} onChange={(e) => setOnTime(e.target.value)} />
        </label>
        <label>
          <span className="att-label">Half day after</span>
          <input type="time" className="input mono" value={halfDay} onChange={(e) => setHalfDay(e.target.value)} />
        </label>
      </div>
      <div className="segmented full" role="group" aria-label="Which days">
        <button aria-pressed={scope === "today"} onClick={() => setScope("today")}>Today only</button>
        <button aria-pressed={scope === "always"} onClick={() => setScope("always")}>Every day from now</button>
      </div>
      <p className="att-desk-hint">Anyone already marked today is checked again against the new times.</p>
      {error && <p className="note bad">{error}</p>}
      <div className="att-times-foot">
        {day.times.changedForDay && (
          <button className="btn ghost sm" disabled={saving} onClick={() => void save(true)}>Back to usual times</button>
        )}
        <span className="grow" />
        <button className="btn ghost sm" disabled={saving} onClick={() => setOpen(false)}>Cancel</button>
        <button className="btn sm" disabled={saving} onClick={() => void save()}>Save times</button>
      </div>
    </div>
  );
}

function Register({ day, busyKey, onMark }: {
  day: AttendanceDay;
  busyKey: string | null;
  onMark: (key: string, status?: TeacherStatus) => void;
}) {
  const [status, setStatus] = useState<StatusFilter>("all");
  const [stream, setStream] = useState<string | null>(null);
  const [withClasses, setWithClasses] = useState(false);
  const [query, setQuery] = useState("");

  /**
   * The server sorts by status, so everyone still to come is at the top when the
   * page opens — the right order to work down. But it sorts again in every answer,
   * so marking someone in threw their row to the bottom of the table under the
   * hand that had just clicked it. Keep the seat each teacher was first given for
   * as long as the page is open; a name the server has not sent before sits last.
   */
  const seats = useRef(new Map<string, number>()).current;
  for (const t of day.teachers) if (!seats.has(t.key)) seats.set(t.key, seats.size);
  const inOrder = [...day.teachers].sort((a, b) => seats.get(a.key)! - seats.get(b.key)!);

  const streams = useMemo(() => [...new Set(day.teachers.flatMap((t) => t.streams))].sort(), [day.teachers]);
  const q = query.trim().toLowerCase();
  const shown = inOrder.filter((t) =>
    (status === "all"
      || (status === "in" && ["on_time", "late", "half_day"].includes(t.status))
      || t.status === status)
    && (!stream || t.streams.includes(stream))
    && (!withClasses || t.classes.length > 0)
    && (!q || t.name.toLowerCase().includes(q) || t.code.toLowerCase().includes(q)));

  const tabs: [StatusFilter, string, number][] = [
    ["all", "Everyone", day.counts.total],
    ["not_in", "Not in yet", day.counts.not_in],
    ["in", "In", day.counts.on_time + day.counts.late + day.counts.half_day],
    ["on_leave", "On leave", day.counts.on_leave],
  ];

  return (
    <>
      <div className="att-filters">
        <div className="segmented" role="group" aria-label="Show">
          {tabs.map(([k, label, n]) => (
            <button key={k} aria-pressed={status === k} onClick={() => setStatus(k)}>
              {label} <span className="att-n">{n}</span>
            </button>
          ))}
        </div>
        <input className="input att-search" type="search" placeholder="Find a teacher" value={query}
               onChange={(e) => setQuery(e.target.value)} aria-label="Find a teacher" />
      </div>
      <div className="chips att-chips">
        {streams.length > 1 && streams.map((s) => (
          <button key={s} className="chip" aria-pressed={stream === s} onClick={() => setStream(stream === s ? null : s)}>
            {s}
          </button>
        ))}
        <button className="chip" aria-pressed={withClasses} onClick={() => setWithClasses(!withClasses)}>
          Has classes today
        </button>
      </div>

      <div className="table-wrap">
        <table className="data att-table">
          <thead>
            <tr><th>Teacher</th><th>Today</th><th>First class</th><th aria-label="Actions" /></tr>
          </thead>
          <tbody>
            {shown.map((t) => (
              <TeacherRow key={t.key} t={t} busy={busyKey === t.key} onMark={onMark} />
            ))}
            {shown.length === 0 && (
              <tr><td colSpan={4} className="att-empty">
                {day.teachers.length === 0 ? "No teachers on the published timetable." : "Nobody matches these filters."}
              </td></tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

const LEAVE_LINE: Record<NonNullable<AttendanceTeacher["leave"]>, string> = {
  full: "Approved leave",
  first_half: "Leave this morning",
  second_half: "Leave this afternoon",
};

function TeacherRow({ t, busy, onMark }: {
  t: AttendanceTeacher;
  busy: boolean;
  onMark: (key: string, status?: TeacherStatus) => void;
}) {
  const first = t.classes[0];
  return (
    <tr className={`att-row ${t.status}`}>
      <td className="name">
        <Person kind="teacher" id={t.key}>{t.name}</Person>
        <span className="sub mono">{t.code}{t.streams.length ? ` · ${t.streams.join(", ")}` : ""}</span>
      </td>
      <td>
        <span className={`att-status ${t.status}`}>{STATUS_LABEL[t.status]}</span>
        {t.leave && <span className="sub">{LEAVE_LINE[t.leave]}</span>}
        {t.arrivedAt && (
          <span className="sub mono">
            {clock(t.arrivedAt)}{t.status !== "on_time" && t.minutesLate ? ` · ${t.minutesLate} min late` : ""}
            {t.method === "by_hand" ? " · by hand" : t.method === "face" ? " · by face" : ""}
          </span>
        )}
      </td>
      <td>
        {first ? (
          <>
            <span className="mono">P{first.period} · {first.start}</span>
            <span className="sub">{first.sectionName} · {t.classes.length} today</span>
          </>
        ) : <span className="muted">No classes today</span>}
      </td>
      <td className="actions">
        {!t.method ? (
          <>
            <button className="btn ghost sm" disabled={busy} onClick={() => onMark(t.key)}>Mark in now</button>
            {!t.leave && (
              <button className="btn ghost sm" disabled={busy} onClick={() => onMark(t.key, "on_leave")}>On leave</button>
            )}
          </>
        ) : (
          <button className="btn ghost sm" disabled={busy} onClick={() => onMark(t.key, "not_in")}
                  title="Take this mark away — they count as not in again">
            <Icon name="undo" size={14} />Undo
          </button>
        )}
      </td>
    </tr>
  );
}

function CoverList({ items, onArrange }: { items: NeedsCover[]; onArrange: () => void }) {
  const toCome = items.filter((c) => !c.started);
  const begun = items.length - toCome.length;
  return (
    <>
      <div className="section-head">
        <h2>Classes needing cover</h2>
        <div className="rest">
          {begun > 0 && <span className="muted">{begun} already begun without their teacher</span>}
          <button className="btn sm" onClick={onArrange} disabled={toCome.length === 0}>Arrange cover</button>
        </div>
      </div>
      {toCome.length === 0 ? (
        <p className="att-none">Every class still to come today has its own teacher in.</p>
      ) : (
        <div className="table-wrap">
          <table className="data att-cover">
            <thead><tr><th>Period</th><th>Class</th><th>Subject</th><th>Teacher</th><th>Cover</th></tr></thead>
            <tbody>
              {toCome.map((c) => (
                <tr key={`${c.teacherKey}|${c.sectionId}|${c.period}`}>
                  <td className="mono">P{c.period} <span className="sub">{c.start}–{c.end}</span></td>
                  <td className="name">{c.sectionName}{c.roomName && <span className="sub">{c.roomName}</span>}</td>
                  <td>{c.subjectName}</td>
                  <td><Person kind="teacher" id={c.teacherKey}>{c.teacherName}</Person><span className="sub">{c.reason === "on_leave" ? "On leave" : "Not in yet"}</span></td>
                  <td><span className="att-status uncovered">Not covered</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
