import { useCallback, useEffect, useState } from "react";
import { useStore } from "../../store/store";
import { Modal } from "../../ui/Modal";
import { Icon } from "../../ui/Icon";
import { apiRequest } from "../../data/api/apiClient";
import { useLive } from "../../data/api/live";
import {
  AREAS, OWN, areaOn, extrasAt, levelsOf, setAreaOn, setExtra, setTabLevel, tabLevel,
  type AreaDef, type Level, type TabDef,
} from "../../domain/tabAccess";
import { aboveMe, holderOf, isBelow, keyFromName, lockedBecause, roleHolder, sameKeys, summary, whyNotGiven, type Holder, type ServerRole } from "./roleBuilder";

const LEVEL_TEXT: Record<Level, string> = { none: "No access", view: "View only", edit: "Can edit" };

export type RoleList = { roles: ServerRole[] | null; failed: boolean; reload: () => void };

/** The server's roles, kept fresh when anyone changes accounts or roles. Off: nothing is fetched. */
export function useServerRoles(enabled: boolean): RoleList {
  const [roles, setRoles] = useState<ServerRole[] | null>(null);
  const [failed, setFailed] = useState(false);
  const reload = useCallback(() => {
    if (!enabled) return;
    apiRequest<ServerRole[]>("/api/roles").then(
      (rows) => { setRoles(rows); setFailed(false); },
      () => setFailed(true),
    );
  }, [enabled]);
  useEffect(reload, [reload]);
  useLive(["users"], reload);
  return { roles, failed, reload };
}

/**
 * The roles the college has, and which tabs each one opens. Kept on the server;
 * only someone who may manage roles sees this.
 */
export function RolesPanel({ list }: { list: RoleList }) {
  const { toast, currentUser, serverKeys } = useStore();
  const { roles, failed, reload: load } = list;
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  // A role just made is shown at once, before the list comes back with it.
  const [fresh, setFresh] = useState<ServerRole | null>(null);
  const editing = roles?.find((r) => r.id === open) ?? (fresh?.id === open ? fresh : null);
  const me = holderOf({ roleKey: currentUser?.roleKey, keys: serverKeys ?? [] }, roles);

  return (
    <>
      <div className="section-head">
        <h2>Roles</h2>
        <div className="rest">
          <button className="btn sm" onClick={() => setAdding(true)} disabled={!roles}>
            <Icon name="plus" size={13} /> New role
          </button>
        </div>
      </div>
      <p className="muted roles-lede">
        A role decides which tabs someone sees, and where they may change things. Pick a role to set it.
      </p>

      {failed && <div className="note bad">The roles could not be loaded. Reload the page to try again.</div>}
      {roles && (
        <ul className="role-list">
          {roles.map((r) => (
            <li key={r.id}>
              <button className="role-card" onClick={() => setOpen(r.id)}>
                <span className="role-card-name">{r.name}</span>
                <span className="role-card-meta">
                  {summary(r.permissions, r.isSystem)} · {r.userCount} {r.userCount === 1 ? "person" : "people"}
                </span>
                {(lockedBecause(r) ?? aboveMe(r, me)) && <Icon name="lock" size={13} />}
              </button>
            </li>
          ))}
        </ul>
      )}

      {editing && (
        <RoleEditor role={editing} me={me} onClose={() => setOpen(null)}
                    onSaved={(message) => { toast(message, "ok"); load(); }} />
      )}
      {adding && roles && (
        <NewRole roles={roles} me={me} onClose={() => setAdding(false)}
                 onMade={(role) => { setAdding(false); toast(`Role “${role.name}” made`, "ok"); setFresh(role); load(); setOpen(role.id); }} />
      )}
    </>
  );
}

function NewRole({ roles, me, onClose, onMade }: { roles: ServerRole[]; me: Holder; onClose: () => void; onMade: (r: ServerRole) => void }) {
  const [name, setName] = useState("");
  const [from, setFrom] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Only roles that can be changed, and that this person could give, are worth copying from.
  const sources = roles.filter((r) => !lockedBecause(r) && isBelow(roleHolder(r), me));

  const save = async () => {
    setError(null);
    const clean = name.trim();
    if (!clean) return setError("Write a name for the role.");
    if (roles.some((r) => r.name.toLowerCase() === clean.toLowerCase())) return setError(`There is already a role called “${clean}”.`);
    setSaving(true);
    try {
      const made = await apiRequest<ServerRole>("/api/roles", {
        method: "POST",
        body: JSON.stringify({
          key: keyFromName(clean, roles.map((r) => r.key)),
          name: clean,
          permissions: roles.find((r) => r.id === from)?.permissions ?? [],
        }),
      });
      onMade(made);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The role could not be made.");
      setSaving(false);
    }
  };

  return (
    <Modal
      title="New role"
      subtitle="Name it after the job, for example Exam office or Accounts. You choose its tabs next."
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={saving} onClick={() => void save()}>{saving ? "Making…" : "Make role"}</button>
        </>
      }
    >
      <label className="field"><span>Name</span>
        <input autoFocus value={name} maxLength={60} onChange={(e) => setName(e.target.value)}
               onKeyDown={(e) => e.key === "Enter" && void save()} placeholder="Exam office" />
      </label>
      <label className="field"><span>Start from</span>
        <select value={from} onChange={(e) => setFrom(e.target.value)}>
          <option value="">Nothing open</option>
          {sources.map((r) => <option key={r.id} value={r.id}>Same as {r.name}</option>)}
        </select>
      </label>
      {error && <div className="note bad">{error}</div>}
    </Modal>
  );
}

function RoleEditor({ role, me, onClose, onSaved }: { role: ServerRole; me: Holder; onClose: () => void; onSaved: (message: string) => void }) {
  const locked = lockedBecause(role) ?? aboveMe(role, me);
  const [keys, setKeys] = useState<string[]>(role.permissions);
  const [name, setName] = useState(role.name);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const changed = !sameKeys(keys, role.permissions) || name.trim() !== role.name;
  // Checked as the tabs change, so Save is offered only for what the server will take.
  const tooStrong = locked || sameKeys(keys, role.permissions) ? null : whyNotGiven(keys, me);

  const save = async () => {
    setError(null);
    if (!name.trim()) return setError("The role needs a name.");
    setSaving(true);
    try {
      if (name.trim() !== role.name) {
        await apiRequest(`/api/roles/${role.id}`, { method: "PATCH", body: JSON.stringify({ name: name.trim() }) });
      }
      if (!sameKeys(keys, role.permissions)) {
        await apiRequest(`/api/roles/${role.id}/permissions`, { method: "PUT", body: JSON.stringify({ permissions: keys }) });
      }
      onSaved(`Saved “${name.trim()}”. Anyone signed in with it sees the change now.`);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The role could not be saved.");
      setSaving(false);
    }
  };

  const remove = async () => {
    setSaving(true);
    try {
      await apiRequest(`/api/roles/${role.id}`, { method: "DELETE" });
      onSaved(`Role “${role.name}” removed`);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The role could not be removed.");
      setSaving(false);
    }
  };

  const canRemove = !locked && role.userCount === 0;

  return (
    <Modal
      title={locked ? role.name : `Role · ${role.name}`}
      subtitle={locked ?? `${role.userCount} ${role.userCount === 1 ? "person has" : "people have"} this role.`}
      onClose={onClose}
      footer={locked ? (
        <button className="btn primary" onClick={onClose}>Close</button>
      ) : confirmDelete ? (
        <>
          <span className="push-left muted">Remove this role for good?</span>
          <button className="btn ghost" onClick={() => setConfirmDelete(false)}>Keep it</button>
          <button className="btn danger" disabled={saving} onClick={() => void remove()}>Remove</button>
        </>
      ) : (
        <>
          {canRemove && <button className="btn ghost push-left" onClick={() => setConfirmDelete(true)}>Remove role</button>}
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={saving || !changed || Boolean(tooStrong)} onClick={() => void save()}>{saving ? "Saving…" : "Save"}</button>
        </>
      )}
    >
      {!locked && (
        <label className="field"><span>Name</span>
          <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        </label>
      )}
      {!locked && <RoleGrid keys={keys} onChange={setKeys} />}
      {tooStrong && <div className="note warn" role="status">{tooStrong}</div>}
      {error && <div className="note bad">{error}</div>}
    </Modal>
  );
}

/** Every area of the sidebar with its tabs, set for one role. */
export function RoleGrid({ keys, onChange }: { keys: string[]; onChange: (k: string[]) => void }) {
  return (
    <div className="role-grid">
      {AREAS.map((area) => (
        <AreaRows key={area.id} area={area} keys={keys} onChange={onChange} />
      ))}
      <fieldset className="role-area">
        <legend className="role-area-head"><span>Their own pages</span></legend>
        <p className="role-area-note">For teachers: these work on their own week and classes.</p>
        {OWN.map((o) => (
          <label key={o.key} className="check">
            <input type="checkbox" checked={keys.includes(o.key)} onChange={(e) => onChange(setExtra(keys, o.key, e.target.checked))} />
            {o.label}
          </label>
        ))}
      </fieldset>
    </div>
  );
}

/**
 * One area of the sidebar. Tabs that open together (all of College setup, say)
 * get one switch for the area, then View only / Can edit per tab; a tab of its
 * own gets No access / View only / Can edit in one row.
 */
function AreaRows({ area, keys, onChange }: { area: AreaDef; keys: string[]; onChange: (k: string[]) => void }) {
  const shared = area.view.length > 0 && area.tabs.length > 1;
  const on = areaOn(area, keys);
  return (
    <fieldset className="role-area">
      <legend className="role-area-head">
        <span>{area.label}</span>
      </legend>
      {shared && (
        <label className="check role-area-switch">
          <input type="checkbox" checked={on} onChange={(e) => onChange(setAreaOn(keys, area, e.target.checked))} />
          Open these tabs
        </label>
      )}
      {(!shared || on) && area.tabs.map((tab) => (
        <TabRow key={tab.label} area={area} tab={tab} keys={keys} onChange={onChange}
                levels={shared ? levelsOf(area, tab).filter((l) => l !== "none") : levelsOf(area, tab)}
                showLabel={area.tabs.length > 1 || tab.label !== area.label} />
      ))}
    </fieldset>
  );
}

function TabRow({ area, tab, keys, onChange, levels, showLabel }: {
  area: AreaDef; tab: TabDef; keys: string[]; onChange: (k: string[]) => void; levels: Level[]; showLabel: boolean;
}) {
  const level = tabLevel(area, tab, keys);
  return (
    <div className="role-tab">
      <div className="role-tab-row">
        <span className="role-tab-name">{showLabel ? tab.label : ""}</span>
        {levels.length > 1 ? (
          <div className="segmented" role="group" aria-label={`${tab.label}: access`}>
            {levels.map((l) => (
              <button key={l} type="button" aria-pressed={level === l} onClick={() => onChange(setTabLevel(keys, area, tab, l))}>
                {LEVEL_TEXT[l]}
              </button>
            ))}
          </div>
        ) : (
          <span className="role-tab-fixed muted">{LEVEL_TEXT[levels[0] ?? "view"]}</span>
        )}
      </div>
      {extrasAt(tab, level).map((x) => (
        <label key={x.key} className="check role-extra">
          <input type="checkbox" checked={keys.includes(x.key)} onChange={(e) => onChange(setExtra(keys, x.key, e.target.checked))} />
          {x.label}
        </label>
      ))}
    </div>
  );
}
