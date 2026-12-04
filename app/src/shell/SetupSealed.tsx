import { useStore } from "../store/store";
import { CONFIG_ROUTES } from "./nav";
import { STAGE } from "../domain/types";
import { readOnlyNote } from "../features/timetables/editRights";

/**
 * Setup pages stay readable at every stage, but only a draft accepts changes.
 * This says so before anyone edits a field and gets a refusal toast. A draft
 * closed to this person (only those listed may change it) says that instead,
 * on the editor too.
 */
export function SetupSealed() {
  const {
    route, activeTimetable, setupEditable, reopenAsDraft, duplicateTimetable, permitted,
  } = useStore();

  if (!activeTimetable) return null;
  const canManage = permitted("timetable.manage");
  const closed = readOnlyNote(activeTimetable);
  const copy = (
    <button className="btn sm" onClick={() => duplicateTimetable(activeTimetable.id, `${activeTimetable.name} — draft`)}>
      Copy into a new draft
    </button>
  );

  if (closed) {
    if (!CONFIG_ROUTES.includes(route) && route !== "editor") return null;
    return (
      <div className="sealed" role="note">
        <span className="lock" aria-hidden>&#128274;</span>
        <span>
          <strong>“{activeTimetable.name}” is open to look at only.</strong>{" "}
          <span className="muted">{closed}</span>
        </span>
        {canManage && <span className="rest">{copy}</span>}
      </div>
    );
  }

  if (setupEditable || !CONFIG_ROUTES.includes(route)) return null;
  const stage = STAGE[activeTimetable.status].label.toLowerCase();

  return (
    <div className="sealed">
      <span className="lock" aria-hidden>&#128274;</span>
      <span>
        <strong>“{activeTimetable.name}” is {stage}.</strong>{" "}
        <span className="muted">
          Its setup is sealed, so what you see here is exactly what it was built from.
          To change any of it, work in a draft.
        </span>
      </span>
      {canManage && (
        <span className="rest">
          {activeTimetable.status === "finalized" ? (
            <button className="btn sm" onClick={() => reopenAsDraft(activeTimetable.id)}>
              Reopen as draft
            </button>
          ) : copy}
        </span>
      )}
    </div>
  );
}
