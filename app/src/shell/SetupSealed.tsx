import { useStore } from "../store/store";
import { CONFIG_ROUTES } from "./nav";
import { STAGE } from "../domain/types";

/**
 * Setup pages stay readable at every stage, but only a draft accepts changes.
 * This says so before anyone edits a field and gets a refusal toast.
 */
export function SetupSealed() {
  const {
    route, activeTimetable, setupEditable, reopenAsDraft, duplicateTimetable, permitted,
  } = useStore();

  if (!activeTimetable || setupEditable || !CONFIG_ROUTES.includes(route)) return null;
  const stage = STAGE[activeTimetable.status].label.toLowerCase();
  const canManage = permitted("timetable.manage");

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
          ) : (
            <button
              className="btn sm"
              onClick={() => duplicateTimetable(activeTimetable.id, `${activeTimetable.name} — draft`)}
            >
              Copy into a new draft
            </button>
          )}
        </span>
      )}
    </div>
  );
}
