import { useCallback, useEffect, useState } from "react";
import { apiRequest } from "../../data/api/apiClient";
import "./face.css";

type RoleRow = { id: string; key: string; name: string; isSystem: boolean; userCount: number; permissions: string[] };

const KEY = "signin.face";
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Which roles may sign in with their face. This is the real switch on the server (the
 * "What each role may do" table above it is the local version and cannot reach it).
 * The developer role is always on. Students never get it, so their role is not listed.
 */
export function FaceRolesPanel() {
  const [roles, setRoles] = useState<RoleRow[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);

  const load = useCallback(async () => {
    try {
      const rows = await apiRequest<RoleRow[]>("/api/roles");
      setRoles(rows.filter((r) => r.key !== "student"));
    } catch {
      setDenied(true);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (denied || !roles) return null;

  const flip = async (role: RoleRow) => {
    setBusy(role.id);
    setError(null);
    const next = role.permissions.includes(KEY) ? role.permissions.filter((k) => k !== KEY) : [...role.permissions, KEY];
    try {
      await apiRequest(`/api/roles/${role.id}/permissions`, { method: "PUT", body: JSON.stringify({ permissions: next }) });
      await load();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <div className="section-head"><h2>Face sign-in by role</h2></div>
      <div className="panel panel-pad face-reg">
        <p>
          People in a role that has this switched on can set up their face on a computer and then sign in by
          looking at the camera. Turning it off for a role removes the face sign-in of everyone in it.
        </p>
        <ul className="face-devices">
          {roles.map((r) => {
            const on = r.isSystem || r.permissions.includes(KEY);
            return (
              <li key={r.id}>
                <span className="grow">
                  <b>{r.name}</b>
                  <span>{r.userCount === 1 ? "1 person" : `${r.userCount} people`}{r.isSystem ? " · always on" : ""}</span>
                </span>
                <label className="check" style={{ margin: 0 }}>
                  <input type="checkbox" checked={on} disabled={r.isSystem || busy === r.id}
                         onChange={() => void flip(r)} aria-label={`${r.name} can sign in with a face`} />
                  <span>{on ? "Can sign in with a face" : "Off"}</span>
                </label>
              </li>
            );
          })}
        </ul>
        {error && <p className="face-err" role="alert">{error}</p>}
      </div>
    </>
  );
}
