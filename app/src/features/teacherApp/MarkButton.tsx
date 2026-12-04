import { CHECK, Icon, SCAN } from "./icons";
import { AWAY_LABEL, AWAY_TEXT, markWindow } from "./markWindow";
import type { Meeting } from "./classAttendance";

/**
 * The Mark attendance button on a class card. It is always there for the teacher's own class,
 * so it is never hunted for: switched off while the teacher is not in (not marked in, on leave,
 * in after the class), switched off with the time it opens until five minutes before, then it
 * opens the register (scanning, or marking by hand once scanning has closed).
 */
export function MarkButton({ meeting, now, onOpen }: { meeting: Meeting; now: Date; onOpen: () => void }) {
  const sheet = meeting.sheet;
  if (meeting.away && !sheet) {
    return (
      <button className="c-att soon" disabled title={AWAY_TEXT[meeting.away]} aria-label={`Mark attendance. ${AWAY_TEXT[meeting.away]}`}>
        <Icon d={SCAN} size={16} />{AWAY_LABEL[meeting.away]}
      </button>
    );
  }
  const w = markWindow(now, meeting.date, meeting.startsAt, meeting.endsAt, true);
  if (w.state === "soon") {
    return (
      <button className="c-att soon" disabled aria-label={`Mark attendance. ${w.label}`}>
        <Icon d={SCAN} size={16} />{w.label}
      </button>
    );
  }
  return (
    <button className={`c-att${sheet ? " taken" : ""}`} onClick={(e) => { e.stopPropagation(); onOpen(); }}
      title={w.state === "closed" ? `Scanning ${w.label.toLowerCase()} · marks can still be set by hand` : undefined}>
      {sheet
        ? <><Icon d={CHECK} size={16} />Attendance · {sheet.present} of {sheet.total}</>
        : <><Icon d={SCAN} size={16} />Mark attendance</>}
    </button>
  );
}
