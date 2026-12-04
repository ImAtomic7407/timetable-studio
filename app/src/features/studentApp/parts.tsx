import { useState } from "react";
import { Icon } from "../teacherApp/icons";
import "../../ui/appTop.css";
import type { Homework, Notice } from "./studentApi";
import crest1x from "../../assets/crest.svg";
import crest2x from "../../assets/crest.svg";
import { dayWords, dueWords, noticeFrom, noticeTo, noticeWhen, shortDate } from "./portal";
import { StudentFiles } from "./studentFiles";

export { Icon };

export const S_ICONS = {
  now: '<circle cx="9" cy="9" r="6.5"/><path d="M9 5.5V9l2.5 1.5"/>',
  doubts: '<path d="M3 4.5h12v8H8l-3.5 3v-3H3z"/><path d="M7 7.5h4"/>',
  settings: '<circle cx="9" cy="9" r="2.4"/><path d="M9 2v2M9 14v2M2 9h2M14 9h2M4 4l1.4 1.4M12.6 12.6 14 14M4 14l1.4-1.4M12.6 5.4 14 4"/>',
  today: '<path d="M3 8.2 9 3l6 5.2V15a.6.6 0 01-.6.6H11v-4.2H7v4.2H3.6A.6.6 0 013 15z"/>',
  week: '<rect x="2.5" y="3.5" width="13" height="12" rx="2"/><path d="M2.5 7.5h13M6.5 2v3M11.5 2v3"/>',
  attendance: '<circle cx="9" cy="9" r="6.5"/><path d="M6 9.2l2.1 2.1L12.2 7"/>',
  homework: '<path d="M4 3.5h10v12H4z"/><path d="M6.5 7h5M6.5 9.5h5M6.5 12h3"/>',
  material: '<path d="M4 2.5h6.5L14 6v9.5H4z"/><path d="M10.5 2.5V6H14"/>',
  notice: '<path d="M3 7.5v3h2.5L11 14V4L5.5 7.5z"/><path d="M13.5 6.5a3.5 3.5 0 010 5"/>',
  sun: '<circle cx="9" cy="9" r="3"/><path d="M9 1.8v1.6M9 14.6v1.6M1.8 9h1.6M14.6 9h1.6M3.9 3.9l1.1 1.1M13 13l1.1 1.1M3.9 14.1 5 13M13 5l1.1-1.1"/>',
  moon: '<path d="M14.5 11.2A6 6 0 016.8 3.5a6 6 0 107.7 7.7z"/>',
  out: '<path d="M7 3.5H4v11h3M11 6l3 3-3 3M14 9H7"/>',
  search: '<circle cx="8" cy="8" r="5"/><path d="m11.8 11.8 3.7 3.7"/>',
  open: '<path d="M10 3.5h4.5V8M14.5 3.5 8.5 9.5M12.5 11v3.5h-9v-9H7"/>',
  down: '<path d="M9 3v9M5 8.5 9 12.5l4-4M3.5 15h11"/>',
  bell: '<path d="M4.5 12.5V8a4.5 4.5 0 019 0v4.5l1.2 1.5H3.3z"/><path d="M7.5 15.5a1.6 1.6 0 003 0"/>',
  more: '<circle cx="4" cy="9" r="1.1"/><circle cx="9" cy="9" r="1.1"/><circle cx="14" cy="9" r="1.1"/>',
} as const;

/** The college crest, from the college's own website (example.edu); master copy in docs/design/assets. */
export function Crest({ size = 40 }: { size?: number }) {
  return (
    <img className="s-crest" src={crest1x} srcSet={`${crest1x} 1x, ${crest2x} 2x`} height={size} width={Math.round((size * 119) / 128)}
      alt="Demo University, Rivertown crest" decoding="async" />
  );
}

/** The college's name: in full, or "DMU" when the header is narrow or the page has scrolled down. */
export function CollegeName({ compact }: { compact: boolean }) {
  return (
    <b className={`s-name${compact ? " compact" : ""}`}>
      <span className="s-name-full">Demo University, Rivertown</span>
      <span className="s-name-short" aria-hidden="true">DMU</span>
    </b>
  );
}

/** Attendance as a ring: the filled part is the share of classes attended. */
export function Ring({ pct, size = 64, stroke = 7, label }: { pct: number | null; size?: number; stroke?: number; label?: string }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const filled = pct === null ? 0 : (Math.min(100, Math.max(0, pct)) / 100) * c;
  return (
    <span className="s-ring" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--s-ring-track)" strokeWidth={stroke} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--s-ring)" strokeWidth={stroke}
          strokeDasharray={`${filled} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      </svg>
      <b>{pct === null ? "–" : `${pct}%`}{label && <small>{label}</small>}</b>
    </span>
  );
}

/** One piece of homework: subject, what to do, when it's due. Details open on a tap when there are any. */
export function HomeworkItem({ h, today }: { h: Homework; today: string }) {
  const [open, setOpen] = useState(false);
  const soon = h.dueDate === today;
  return (
    <li className={`s-hw${soon ? " soon" : ""}`}>
      <div className="s-hw-top">
        <span className="s-subj">{h.subjectName}</span>
        <span className={`s-due${soon ? " today" : ""}`}>{dueWords(h, today)}</span>
      </div>
      <p className="s-hw-title" data-ui-skip>{h.title}</p>
      {h.details && (open
        ? <p className="s-hw-more" data-ui-skip>{h.details}</p>
        : <button type="button" className="s-link" onClick={() => setOpen(true)}>Details</button>)}
      <StudentFiles post={{ area: "homework", id: h.id }} files={h.files} />
      <p className="s-meta">Set by {h.teacherName}</p>
    </li>
  );
}

/** Homework already due: one short line each, newest first. */
export function PastHomework({ items, today, limit }: { items: Homework[]; today: string; limit?: number }) {
  const shown = limit ? items.slice(0, limit) : items;
  if (!shown.length) return null;
  return (
    <ul className="s-past">
      {shown.map((h) => (
        <li key={h.id}>
          <span className="s-past-day">{dayWords(h.dueDate, today) === "Today" ? "Today" : shortDate(h.dueDate)}</span>
          <span className="s-past-subj">{h.subjectName}</span>
          <span className="s-past-title">{h.title}</span>
        </li>
      ))}
    </ul>
  );
}

/** The notice board: newest first; a long notice opens on a tap. */
export function NoticeList({ notices, today, limit }: { notices: Notice[]; today: string; limit?: number }) {
  const [open, setOpen] = useState<string | null>(null);
  const shown = limit ? notices.slice(0, limit) : notices;
  if (!shown.length) return <p className="s-empty">Nothing on the notice board.</p>;
  return (
    <ul className="s-notices">
      {shown.map((n) => {
        const long = n.body.length > 160;
        const isOpen = open === n.id || !long;
        return (
          <li key={n.id} className={n.byTeacher ? "teacher" : "office"}>
            <div className="s-n-top">
              <span className="s-n-from">{noticeFrom(n)}</span>
              <span className="s-n-when">{noticeWhen(n, today)}</span>
            </div>
            <p className="s-n-title" data-ui-skip>{n.title}</p>
            {n.body && <p data-ui-skip className={`s-n-body${isOpen ? "" : " cut"}`}>{n.body}</p>}
            {long && !isOpen && <button type="button" className="s-link" onClick={() => setOpen(n.id)}>Read all</button>}
            <p className="s-meta">For {noticeTo(n)}{n.until ? ` · until ${shortDate(n.until)}` : ""}</p>
          </li>
        );
      })}
    </ul>
  );
}

export function Section({ title, aside, children, className = "" }: { title: string; aside?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`s-sec ${className}`}>
      <header className="s-sec-head"><h2>{title}</h2>{aside && <span className="s-sec-aside">{aside}</span>}</header>
      {children}
    </section>
  );
}
