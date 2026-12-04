import { useMemo, useState } from "react";
import { useStore } from "../../store/store";
import { ApiError, apiRequest } from "../../data/api/apiClient";
import type { Timetable, TimetableAccess } from "../../domain/types";
import { Modal } from "../../ui/Modal";
import { accessSummary } from "./editRights";

/**
 * The developer's choice of who may change one timetable. Everyone else only
 * sees the result. The server checks it is the developer and that each person
 * is a staff or teacher account that is switched on.
 */
export function AccessModal({ timetable, onClose }: { timetable: Timetable; onClose: () => void }) {
  const { snap, toast } = useStore();
  const start = timetable.access!;
  const [mode, setMode] = useState<TimetableAccess["editAccess"]>(start.editAccess);
  const [ids, setIds] = useState<Set<string>>(() => new Set(start.editors.map((e) => e.id)));
  const [find, setFind] = useState("");
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);

  const people = useMemo(() => (snap?.users ?? [])
    .filter((u) => u.active && u.roleKey !== "student" && u.role !== "dev")
    .sort((a, b) => a.name.localeCompare(b.name)), [snap?.users]);
  const q = find.trim().toLowerCase();
  const shown = q ? people.filter((u) => `${u.name} ${u.username} ${u.roleName ?? ""}`.toLowerCase().includes(q)) : people;
  const flip = (id: string) => setIds((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });

  const save = async () => {
    setBusy(true);
    setRefused(null);
    try {
      await apiRequest(`/api/timetables/${timetable.id}/access`, {
        method: "PUT", body: JSON.stringify({ editAccess: mode, editorIds: [...ids] }),
      });
      toast(`Saved who may change “${timetable.name}”`, "ok");
      onClose();
    } catch (e) {
      setRefused(e instanceof ApiError ? e.message : "The server could not be reached. Nothing was changed.");
      setBusy(false);
    }
  };

  return (
    <Modal title={`Who may change “${timetable.name}”`}
           subtitle="Everyone who can see timetables can still look at it and its settings."
           onClose={onClose}
           footer={
             <>
               <button className="btn ghost" onClick={onClose}>Cancel</button>
               <button className="btn primary" disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</button>
             </>
           }>
      <label className="field">
        <span>Who may change it</span>
        <select value={mode} onChange={(e) => setMode(e.target.value === "OPEN" ? "OPEN" : "LISTED")}>
          <option value="LISTED">Only the people ticked below</option>
          <option value="OPEN">Anyone whose role may change timetables</option>
        </select>
        <small className="muted">{accessSummary(mode, ids.size)}</small>
      </label>
      {mode === "LISTED" && (
        <fieldset className="field editor-pick">
          <legend>People who may change it</legend>
          {people.length > 8 && (
            <input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find by name" aria-label="Find by name" />
          )}
          <ul>
            {shown.map((u) => (
              <li key={u.id}>
                <label className="check">
                  <input type="checkbox" checked={ids.has(u.id)} onChange={() => flip(u.id)} />
                  <span><b>{u.name}</b> <span className="muted">{u.roleName ?? u.role}</span></span>
                </label>
              </li>
            ))}
            {!shown.length && <li className="muted">{people.length ? "Nobody by that name." : "No other accounts are switched on."}</li>}
          </ul>
        </fieldset>
      )}
      {refused && <div className="note bad" role="alert">{refused}</div>}
    </Modal>
  );
}
