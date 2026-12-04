import { useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "../../store/store";
import { Modal } from "../../ui/Modal";
import { Icon } from "../../ui/Icon";
import { Tabs, tabIds } from "../../ui/Tabs";
import { PERMISSIONS, ROLES, type Permission, type Role, type User } from "../../domain/types";
import { roleBlurb, roleLabel } from "../../domain/auth";
import { permissionText } from "../../domain/permissionText";
import { getAuthPort, isBackendDomain } from "../../data/domains/registry";
import { apiRequest, getToken } from "../../data/api/apiClient";
import { builtInRole } from "../../data/domains/auth/authMap";
import { QrCardModal, type CardSource } from "./QrCardModal";
import { RolesPanel, useServerRoles } from "./RolesPanel";
import { holderOf, isBelow, roleHolder, rolesFor, summary, type Holder, type ServerRole } from "./roleBuilder";
import { StudentAccounts } from "./StudentAccounts";
import { shortWhen } from "./shortWhen";
import { FaceRegister } from "../face/FaceRegister";
import { FaceRolesPanel } from "../face/FaceRolesPanel";
import { FaceScanFor } from "../face/FaceScanFor";
import { SaveCardsModal } from "../cards/SaveCardsModal";
import { rootFolder } from "../cards/cardFiles";
import { gatherTeachers, teacherAccounts } from "../cards/gather";

type Tab = "staff" | "students";

export function UsersPage() {
  const { permitted } = useStore();
  const [tab, setTab] = useState<Tab>("staff");
  // Students are kept by the server and managed by those who may; everyone else sees staff only.
  const showStudents = permitted("students.accounts") || permitted("students.view");
  const at: Tab = showStudents ? tab : "staff";

  return (
    <div className="page scroll">
      <div className="page-head">
        <div>
          <h1>Users &amp; roles</h1>
        </div>
      </div>

      {showStudents && (
        <Tabs id="users" label="People" value={at} onChange={setTab}
              tabs={[{ key: "staff", text: "Staff" }, { key: "students", text: "Students" }]} />
      )}

      <section role={showStudents ? "tabpanel" : undefined} id={tabIds("users", at).panel}
               aria-labelledby={showStudents ? tabIds("users", at).tab : undefined}>
        {at === "staff" ? <StaffPanel /> : <StudentAccounts />}
      </section>
    </div>
  );
}

/**
 * The role an account is given. On the server it lists the server's roles,
 * including ones made in the role builder, that fit this kind of account;
 * locally the three built-in ones.
 */
function RolePick({ roles, user, isTeacher, onPick, className, label, me }: {
  roles: ServerRole[] | null; user: Pick<User, "role" | "roleKey">; isTeacher: boolean;
  onPick: (p: Pick<User, "role" | "roleKey">) => void; className?: string; label?: string;
  /** On the server: only roles below this person are offered (the server refuses the rest). */
  me?: Holder;
}) {
  if (!roles) {
    return (
      <select className={className} aria-label={label} value={user.role}
              onChange={(e) => onPick({ role: e.target.value as Role, roleKey: e.target.value })}>
        {ROLES.map((r) => <option key={r} value={r}>{roleLabel[r]}</option>)}
      </select>
    );
  }
  const fits = rolesFor(roles, isTeacher).filter((r) => !me || isBelow(roleHolder(r), me));
  const current = user.roleKey ?? user.role;
  return (
    <select className={className} aria-label={label} value={current}
            onChange={(e) => onPick({ roleKey: e.target.value, role: builtInRole(e.target.value, isTeacher) })}>
      {!fits.some((r) => r.key === current) && <option value={current}>{roles.find((r) => r.key === current)?.name ?? current}</option>}
      {fits.map((r) => <option key={r.id} value={r.key}>{r.name}</option>)}
    </select>
  );
}

function StaffPanel() {
  const { snap, saveEntity, resetPassword, impersonate, permitted, currentUser, toast, serverKeys } = useStore();
  // On the server, roles are the server's own (the role builder makes more); locally the three built-in ones.
  const onServer = isBackendDomain("auth") && serverKeys !== null;
  const roleList = useServerRoles(onServer && permitted("users.manage"));
  const serverRoles = onServer ? roleList.roles : null;
  const [reset, setReset] = useState<{ user: User; password: string } | null>(null);
  const [cardFor, setCardFor] = useState<User | null>(null);
  const [adding, setAdding] = useState(false);
  const [savingCards, setSavingCards] = useState(false);

  // Who has face sign-in set up. Only the server knows, so the mark is absent on the local version.
  const [faces, setFaces] = useState<Record<string, number>>({});
  const loadFaces = () =>
    getAuthPort().faceRegistered().then(
      (rows) => setFaces(Object.fromEntries(rows.map((r) => [r.userId, r.devices]))),
      () => setFaces({}),
    );
  useEffect(() => {
    if (isBackendDomain("auth")) void loadFaces();
  }, []);
  const [faceFor, setFaceFor] = useState<User | null>(null);

  if (!snap) return null;
  const canManage = permitted("users.manage");
  const canViewAs = permitted("impersonate");
  const faceLive = isBackendDomain("auth");
  const isDev = currentUser?.role === "dev";
  // Nobody acts on an account whose role is not below their own (the server refuses it too);
  // their own account is the exception, where the server has its own rules.
  const me = serverRoles ? holderOf({ roleKey: currentUser?.roleKey, keys: serverKeys ?? [] }, serverRoles) : undefined;
  const mayActOn = (u: User) => {
    if (!me || u.id === currentUser?.id) return true;
    const theirs = serverRoles?.find((r) => r.key === u.roleKey);
    return !theirs || isBelow(roleHolder(theirs), me);
  };

  const patch = (id: string, p: Partial<User>) =>
    saveEntity("users", snap.users.map((u) => (u.id === id ? { ...u, ...p } : u)),
      "users.update", `Updated ${snap.users.find((u) => u.id === id)?.username}`);

  const togglePermission = (role: Role, perm: Permission) => {
    const have = snap.permissions[role] ?? [];
    saveEntity("permissions", {
      ...snap.permissions,
      [role]: have.includes(perm) ? have.filter((p) => p !== perm) : [...have, perm],
    }, "users.permissions", `Permissions changed for ${role}`);
  };

  return (
    <>
      <div className="section-head">
        <h2>Staff</h2>
        {canManage && (
          <div className="rest">
            <button className="btn primary sm" onClick={() => setAdding(true)}>
              <Icon name="plus" size={13} /> Add account
            </button>
          </div>
        )}
      </div>

      {faceLive && currentUser && <FaceRegister skin="office" onChanged={() => void loadFaces()} />}
      {faceLive && canManage && <FaceRolesPanel />}

      <div className="section-head">
        <h2>Accounts</h2>
        {/* Cards are kept by the server; only those who may show one card may save them all. */}
        {canManage && isBackendDomain("auth") && (
          <div className="rest">
            <button className="btn sm" onClick={() => setSavingCards(true)}>
              <Icon name="save" size={13} /> Save teachers' cards
            </button>
          </div>
        )}
      </div>
      <div className="table-wrap">
        <table className="data stacked users-table">
          <thead>
            <tr>
              <th>Name</th><th>Username</th><th>Role</th><th>Linked teacher</th><th>Active</th><th>Last sign-in</th>
              {(canManage || canViewAs) && <th><span className="sr-only">Actions</span></th>}
            </tr>
          </thead>
          <tbody>
            {snap.users.map((u) => (
              <tr key={u.id}>
                <td className="name">
                  {u.name}
                  {u.mustChangePassword && <span className="pill gold">must reset</span>}
                  {faces[u.id] && <span className="pill" title="Can sign in with their face">face</span>}
                </td>
                <td className="mono">{u.username}</td>
                <td data-label="Role">
                  {canManage && mayActOn(u) && !(onServer && !serverRoles) ? (
                    <RolePick className="input role-pick" label={`Role of ${u.name}`} roles={serverRoles} user={u}
                              isTeacher={Boolean(u.teacherId)} me={me} onPick={(p) => patch(u.id, p)} />
                  ) : u.roleName ?? roleLabel[u.role]}
                </td>
                <td className="muted" data-label="Teacher">{snap.teachers.find((t) => t.id === u.teacherId)?.name ?? (u.teacherId ? "A teacher" : "—")}</td>
                <td data-label="Can sign in">
                  {canManage && mayActOn(u) && u.id !== currentUser?.id ? (
                    <label className="check tight">
                      <input type="checkbox" checked={u.active} aria-label={`${u.name} can sign in`}
                             onChange={(e) => patch(u.id, { active: e.target.checked })} />
                    </label>
                  ) : u.active ? "Yes" : "No"}
                </td>
                <td className="mono muted when" data-label="Last sign-in">{u.lastLoginAt ? shortWhen(u.lastLoginAt) : "never"}</td>
                {(canManage || canViewAs) && (
                  <td className="actions">
                    <div className="row-actions">
                      {canManage && mayActOn(u) && (
                        <>
                          <button className="btn sm ghost" onClick={() => setCardFor(u)}>
                            <Icon name="grid" size={13} /> QR card<span className="sr-only"> for {u.name}</span>
                          </button>
                          <button className="btn sm ghost"
                                  onClick={async () => {
                                    const password = await resetPassword(u.id);
                                    if (password) setReset({ user: u, password });
                                  }}>Reset password<span className="sr-only"> for {u.name}</span></button>
                        </>
                      )}
                      {/* Setting someone's face is the developer's alone (the server checks it too). */}
                      {faceLive && isDev && u.id !== currentUser?.id && (
                        <button className="btn sm ghost" onClick={() => setFaceFor(u)}>
                          <Icon name="eye" size={13} /> {faces[u.id] ? "Change face" : "Face"}<span className="sr-only"> for {u.name}</span>
                        </button>
                      )}
                      {canViewAs && mayActOn(u) && u.id !== currentUser?.id && (
                        <button className="btn sm ghost" onClick={() => impersonate(u.id)}>View as<span className="sr-only"> {u.name}</span></button>
                      )}
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {onServer ? (
        serverKeys?.includes("roles.manage") && <RolesPanel list={roleList} />
      ) : (<>
      <div className="section-head">
        <h2>What each role may do</h2>
        <div className="rest muted">Changes apply immediately, including to anyone signed in.</div>
      </div>
      <div className="table-wrap">
        <table className="data perm-table">
          <thead>
            <tr><th>May…</th>{ROLES.map((r) => <th key={r} className="center">{roleLabel[r]}</th>)}</tr>
          </thead>
          <tbody>
            {PERMISSIONS.map((p) => (
              <tr key={p}>
                <td className="plain">{permissionText[p]}</td>
                {ROLES.map((r) => (
                  <td key={r} className="center">
                    <input type="checkbox" className="perm-box" aria-label={`${roleLabel[r]}: ${permissionText[p]}`}
                           checked={(snap.permissions[r] ?? []).includes(p)}
                           disabled={!canManage || r === "dev"}
                           onChange={() => togglePermission(r, p)} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      </>)}

      {adding && <AddAccount roles={serverRoles && me ? serverRoles.filter((r) => isBelow(roleHolder(r), me)) : serverRoles} onClose={() => setAdding(false)} onMade={(user, password) => setReset({ user, password })} />}
      {reset && (
        <Modal sticky title={`New password — ${reset.user.name}`}
               subtitle="Give it to them now. They must change it at their next sign-in."
               onClose={() => setReset(null)}
               footer={<button className="btn primary" onClick={() => setReset(null)}>Done</button>}>
          <dl className="secret">
            <div><dt>Sign in with</dt><dd className="mono">{reset.user.username}</dd></div>
            <div><dt>Password</dt><dd className="mono">{reset.password}</dd></div>
          </dl>
        </Modal>
      )}
      {savingCards && <SaveTeacherCards users={snap.users} onClose={() => setSavingCards(false)} />}
      {cardFor && <StaffCard user={cardFor} onClose={() => setCardFor(null)} />}
      {faceFor && (
        <FaceScanFor
          person={faceFor}
          hasFace={Boolean(faces[faceFor.id])}
          onClose={() => setFaceFor(null)}
          onChanged={(message) => { toast(message, "ok"); void loadFaces(); }}
        />
      )}
    </>
  );
}

function StaffCard({ user, onClose }: { user: User; onClose: () => void }) {
  const id = user.id;
  const source = useMemo<CardSource>(() => {
    const port = getAuthPort();
    return {
      status: () => port.getQrStatus(id),
      view: () => port.viewQr(id),
      issue: () => port.issueQr(id),
      revoke: () => port.revokeQr(id),
    };
  }, [id]);
  return (
    <QrCardModal
      title={`QR card — ${user.name}`}
      subtitle={`${user.username} · ${user.roleName ?? roleLabel[user.role]}`}
      name={user.name}
      line={user.roleName ?? roleLabel[user.role]}
      source={source}
      onClose={onClose}
    />
  );
}

/** Each teacher's sign-in card as it is now, one picture each. Never makes a new card. */
function SaveTeacherCards({ users, onClose }: { users: User[]; onClose: () => void }) {
  const n = teacherAccounts(users).length;
  return (
    <SaveCardsModal title="Save teachers' cards" onClose={onClose}
      gather={(step) => gatherTeachers(users, step, (id) => getAuthPort().viewQr(id))}>
      <p>
        One picture for each of the {n === 1 ? "1 teacher" : `${n} teachers`} who can sign in, with their sign-in QR card and name,
        ready to print. A teacher who has no card yet is listed at the end; no card is made or changed.
      </p>
      <p className="cards-path"><span>Saved as, for example</span>{rootFolder(new Date())} / Teachers / Anita Rao (T012).png</p>
      <p className="ctl-hint">Each picture signs that teacher in, so keep the folder private and delete it once the cards are printed. Every card saved is written in the audit log.</p>
    </SaveCardsModal>
  );
}

/**
 * A new sign-in for someone at the college. Once it is made, the office is
 * shown a one-time password to hand over; they choose their own at first
 * sign-in. A teacher's account is tied to their teacher record (by the
 * server's own id, so it is read from /api/teachers) so they see their own week.
 */
function AddAccount({ roles, onClose, onMade }: { roles: ServerRole[] | null; onClose: () => void; onMade: (user: User, password: string) => void }) {
  const { snap, saveEntity, resetPassword, toast } = useStore();
  const handled = useRef(false);
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  // The first role offered: the registrar when this person may give it, else a teacher, else whatever is below them.
  const [roleKey, setRoleKey] = useState(() => {
    const keys = roles?.filter((r) => r.forKind !== "STUDENT").map((r) => r.key);
    return !keys || keys.includes("registrar") ? "registrar" : keys.includes("teacher") ? "teacher" : keys[0] ?? "registrar";
  });
  const chosen = roles?.find((r) => r.key === roleKey);
  // Must a teacher be behind it (the teacher role), or may one be (a role made in the role builder)?
  const teacherNeed: "must" | "may" | "no" = roles
    ? chosen?.forKind === "TEACHER" ? "must" : chosen && chosen.forKind === null && !chosen.isSystem && !(chosen.key in roleLabel) ? "may" : "no"
    : roleKey === "teacher" ? "must" : "no";
  const [teacherId, setTeacherId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const [staff, setStaff] = useState<{ id: string; name: string }[] | null>(null);

  useEffect(() => {
    if (!getToken()) return;
    apiRequest<{ id: string; name: string }[]>("/api/teachers").then(setStaff).catch(() => setStaff(null));
  }, []);

  // Suggest a username from the name until the person types their own.
  const suggested = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, ".").replace(/^[^a-z]+|\.+$/g, "");
  const user = touched ? username : suggested;
  const made = snap?.users.find((u) => u.username === user);

  // The account is in the list once the server has made it.
  useEffect(() => {
    if (!saving || !made || handled.current) return;
    handled.current = true;
    void (async () => {
      const password = await resetPassword(made.id);
      if (password) onMade(made, password);
      else toast(`Account made for ${made.name}. Use “Reset password” to give them a password.`, "ok");
      onClose();
    })();
  }, [saving, made, onClose, onMade, resetPassword, toast]);

  if (!snap) return null;

  const save = async () => {
    setError(null);
    if (!name.trim()) return setError("Write their name.");
    if (!/^[a-z][a-z0-9.-]*$/.test(user)) return setError("Username: small letters, numbers, dots or dashes, starting with a letter.");
    if (made) return setError(`“${user}” is already taken.`);
    if (teacherNeed === "must" && !teacherId) return setError("Choose which teacher this account is for.");
    const forTeacher = teacherNeed !== "no" && Boolean(teacherId);
    const role = builtInRole(roleKey, forTeacher);
    const draft: User = {
      id: `new-${Date.now()}`, username: user, name: name.trim(), email: "", role, roleKey,
      passwordHash: "", mustChangePassword: true, teacherId: forTeacher ? teacherId : null,
      lastLoginAt: null, active: true, theme: "light",
    };
    setSaving(true);
    await saveEntity("users", [...snap.users, draft], "users.create", `Added ${user} as ${chosen?.name ?? roleLabel[role]}`);
    // Still here after the save: it was refused (the store has said why).
    window.setTimeout(() => setSaving(false), 400);
  };

  const withAccount = new Set(snap.users.map((u) => u.teacherId).filter(Boolean));
  const teachers = [...(staff ?? snap.teachers)].sort((a, b) => a.name.localeCompare(b.name));

  return (
    <Modal
      title="Add account"
      subtitle="Once it is made you will see a one-time password to give them. They choose their own at first sign-in."
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={saving} onClick={() => void save()}>{saving ? "Adding…" : "Add account"}</button>
        </>
      }
    >
      <label className="field"><span>Name</span>
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name" />
      </label>
      <label className="field"><span>Username</span>
        <input className="mono" value={user} autoCapitalize="none" spellCheck={false}
               onChange={(e) => { setTouched(true); setUsername(e.target.value.toLowerCase()); }} />
      </label>
      <label className="field"><span>Role</span>
        <select value={roleKey} onChange={(e) => setRoleKey(e.target.value)}>
          {roles
            ? roles.filter((r) => r.forKind !== "STUDENT").map((r) => <option key={r.id} value={r.key}>{r.name}</option>)
            : ROLES.map((r) => <option key={r} value={r}>{roleLabel[r]}</option>)}
        </select>
        <p className="ctl-hint">
          {roles ? (chosen ? `Opens ${summary(chosen.permissions, chosen.isSystem).toLowerCase()}.` : "") : roleBlurb[roleKey as Role]}
        </p>
      </label>
      {teacherNeed !== "no" && (
        <label className="field"><span>Teacher</span>
          <select value={teacherId} onChange={(e) => setTeacherId(e.target.value)}>
            <option value="">{teacherNeed === "must" ? "Choose a teacher…" : "Not a teacher (office staff)"}</option>
            {teachers.map((t) => (
              <option key={t.id} value={t.id}>{t.name}{withAccount.has(t.id) ? " (has an account)" : ""}</option>
            ))}
          </select>
        </label>
      )}
      {error && <div className="note bad">{error}</div>}
    </Modal>
  );
}
