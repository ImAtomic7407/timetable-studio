import { useEffect, useState } from "react";
import qrcode from "qrcode-generator";
import { useStore } from "../../store/store";
import { Modal } from "../../ui/Modal";
import { Icon } from "../../ui/Icon";
import { PERMISSIONS, ROLES, type Permission, type Role, type User } from "../../domain/types";
import { roleBlurb, roleLabel } from "../../domain/auth";
import { getAuthPort } from "../../data/domains/registry";
import type { QrStatus } from "../../data/domains/auth/authPort";
import { apiRequest, getToken } from "../../data/api/apiClient";

export function UsersPage() {
  const { snap, saveEntity, resetPassword, impersonate, permitted, currentUser } = useStore();
  const [reset, setReset] = useState<{ user: User; password: string } | null>(null);

  const [qrModalUser, setQrModalUser] = useState<User | null>(null);
  const [qrStatus, setQrStatus] = useState<QrStatus | null>(null);
  const [issuedPayload, setIssuedPayload] = useState<string | null>(null);
  const [issuedCode, setIssuedCode] = useState<string | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [loadingQr, setLoadingQr] = useState(false);
  const [adding, setAdding] = useState(false);

  if (!snap) return null;
  const canManage = permitted("users.manage");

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

  const openQrModal = async (u: User) => {
    setQrModalUser(u);
    setIssuedPayload(null);
    setIssuedCode(null);
    setConfirmRevoke(false);
    setLoadingQr(true);
    try {
      const status = await getAuthPort().getQrStatus(u.id);
      setQrStatus(status);
    } catch {
      setQrStatus({ hasCredential: false, issuedAt: null, lastUsedAt: null });
    } finally {
      setLoadingQr(false);
    }
  };

  const handleIssueQr = async () => {
    if (!qrModalUser) return;
    setLoadingQr(true);
    try {
      const res = await getAuthPort().issueQr(qrModalUser.id);
      setIssuedPayload(res.payload);
      setIssuedCode(res.cardCode ?? null);
      const status = await getAuthPort().getQrStatus(qrModalUser.id);
      setQrStatus(status);
    } catch (err) {
      alert(`Failed to issue QR: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setLoadingQr(false);
    }
  };

  const handleRevokeQr = async () => {
    if (!qrModalUser) return;
    setLoadingQr(true);
    try {
      await getAuthPort().revokeQr(qrModalUser.id);
      setIssuedPayload(null);
      setIssuedCode(null);
      setConfirmRevoke(false);
      const status = await getAuthPort().getQrStatus(qrModalUser.id);
      setQrStatus(status);
    } catch (err) {
      alert(`Failed to revoke QR: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setLoadingQr(false);
    }
  };

  const generateQrSvg = (payload: string) => {
    try {
      const qr = qrcode(0, "M");
      qr.addData(payload);
      qr.make();
      return qr.createSvgTag({ scalable: true, margin: 4 });
    } catch {
      return "";
    }
  };

  return (
    <div className="page scroll">
      <div className="section-head">
        <h1>Users &amp; roles</h1>
        <div className="rest">
          <button className="btn primary sm" disabled={!canManage} onClick={() => setAdding(true)}>
            <Icon name="plus" size={13} /> Add account
          </button>
        </div>
      </div>
      <p className="lede">
        Passwords are stored as SHA-256 hashes, so nobody — including you — can read one back. A reset
        sets the account to <code className="mono">username123</code> and forces a change at next sign-in.
        Each person can also be issued a static QR identity card for instant sign-in.
      </p>

      <div className="table-wrap">
        <table className="data">
          <thead>
            <tr>
              <th>Name</th><th>Username</th><th>Role</th><th>Linked teacher</th><th>Active</th><th>Last sign-in</th><th />
            </tr>
          </thead>
          <tbody>
            {snap.users.map((u) => (
              <tr key={u.id}>
                <td className="name">
                  {u.name}
                  {u.mustChangePassword && <span className="pill gold" style={{ marginLeft: 8 }}>must reset</span>}
                </td>
                <td className="mono">{u.username}</td>
                <td>
                  <select className="input" style={{ width: 150 }} disabled={!canManage} value={u.role}
                          onChange={(e) => patch(u.id, { role: e.target.value as Role })}>
                    {ROLES.map((r) => <option key={r} value={r}>{roleLabel[r]}</option>)}
                  </select>
                </td>
                <td className="muted">{snap.teachers.find((t) => t.id === u.teacherId)?.name ?? u.teacherId ?? "—"}</td>
                <td>
                  <label className="check" style={{ margin: 0 }}>
                    <input type="checkbox" checked={u.active} disabled={!canManage || u.id === currentUser?.id}
                           onChange={(e) => patch(u.id, { active: e.target.checked })} />
                  </label>
                </td>
                <td className="mono muted">{u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : "never"}</td>
                <td className="actions">
                  <button className="btn sm ghost" disabled={!canManage} onClick={() => openQrModal(u)}>
                    <Icon name="grid" size={13} /> QR card
                  </button>{" "}
                  <button className="btn sm" disabled={!canManage}
                          onClick={async () => {
                            const password = await resetPassword(u.id);
                            if (password) setReset({ user: u, password });
                          }}>Reset password</button>{" "}
                  <button className="btn sm ghost" disabled={!permitted("impersonate") || u.id === currentUser?.id}
                          onClick={() => impersonate(u.id)}>View as</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="section-head">
        <h2>What each role may do</h2>
        <div className="rest"><span className="muted" style={{ fontSize: 12.5 }}>Changes apply immediately, including to anyone signed in.</span></div>
      </div>
      <div className="table-wrap">
        <table className="data">
          <thead>
            <tr><th>Permission</th>{ROLES.map((r) => <th key={r} style={{ textAlign: "center" }}>{roleLabel[r]}</th>)}</tr>
          </thead>
          <tbody>
            {PERMISSIONS.map((p) => (
              <tr key={p}>
                <td className="name mono" style={{ fontWeight: 400 }}>{p}</td>
                {ROLES.map((r) => (
                  <td key={r} style={{ textAlign: "center" }}>
                    <input type="checkbox" style={{ accentColor: "var(--gold)", width: 15, height: 15 }}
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

      {adding && <AddAccount onClose={() => setAdding(false)} />}

      {reset && (
        <Modal title={`Password reset for ${reset.user.username}`}
               subtitle="Give them this once. They must change it at next sign-in."
               onClose={() => setReset(null)}
               footer={<button className="btn primary" onClick={() => setReset(null)}>Done</button>}>
          <p className="mono" style={{
            margin: 0, padding: "14px 16px", borderRadius: 9, fontSize: 18,
            background: "var(--bg-soft)", border: "1px solid var(--gold-line)", color: "var(--gold-bright)",
          }}>{reset.password}</p>
        </Modal>
      )}

      {qrModalUser && (
        <Modal
          title={`QR Identity Card — ${qrModalUser.name}`}
          subtitle={`Account: ${qrModalUser.username} (${roleLabel[qrModalUser.role]})`}
          onClose={() => setQrModalUser(null)}
          footer={
            <div style={{ display: "flex", gap: 10, width: "100%", justifyContent: "space-between" }}>
              <div>
                {qrStatus?.hasCredential && !confirmRevoke && (
                  <button className="btn sm danger" onClick={() => setConfirmRevoke(true)} disabled={loadingQr}>
                    Revoke credential
                  </button>
                )}
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                {issuedPayload && (
                  <button className="btn sm primary" onClick={() => window.print()}>
                    Print card
                  </button>
                )}
                <button className="btn sm ghost" onClick={() => setQrModalUser(null)}>
                  Close
                </button>
              </div>
            </div>
          }
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            <div style={{ background: "var(--bg-soft)", padding: 12, borderRadius: 8, fontSize: 13 }}>
              <div><strong>Status:</strong> {qrStatus?.hasCredential ? "Active credential issued" : "No active credential"}</div>
              <div><strong>Issued:</strong> {qrStatus?.issuedAt ? new Date(qrStatus.issuedAt).toLocaleString() : "Never"}</div>
              <div><strong>Last Used:</strong> {qrStatus?.lastUsedAt ? new Date(qrStatus.lastUsedAt).toLocaleString() : "Never"}</div>
            </div>

            <div style={{ display: "flex", gap: 10 }}>
              <button className="btn primary sm" onClick={handleIssueQr} disabled={loadingQr}>
                {qrStatus?.hasCredential ? "Re-issue QR card" : "Issue QR card"}
              </button>
            </div>

            {qrStatus?.hasCredential && !issuedPayload && (
              <p className="ctl-hint" style={{ margin: 0 }}>
                Re-issuing stops their current card working, including the card already printed for them.
                Print the new one here, or re-cut the printed card with{" "}
                <code className="mono">npm run qr:cards -- --user {qrModalUser.username} --replace</code>.
              </p>
            )}

            {confirmRevoke && (
              <div style={{ padding: 12, border: "1px solid var(--danger)", background: "var(--danger-bg)", borderRadius: 8, fontSize: 13 }}>
                <p style={{ margin: "0 0 10px", color: "var(--danger)" }}>
                  Their card stops working immediately. Issue a new one to replace it.
                </p>
                <div style={{ display: "flex", gap: 8 }}>
                  <button className="btn sm danger" onClick={handleRevokeQr} disabled={loadingQr}>
                    Confirm revoke
                  </button>
                  <button className="btn sm ghost" onClick={() => setConfirmRevoke(false)}>
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {issuedPayload && (
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 12, marginTop: 8 }}>
                <div className="qr-card-printable" style={{
                  border: "1px solid var(--line-2)",
                  borderRadius: 12,
                  padding: 20,
                  background: "var(--surface)",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  textAlign: "center",
                  width: 220,
                  boxShadow: "var(--shadow)",
                }}>
                  <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: 1, textTransform: "uppercase", color: "var(--mute)", marginBottom: 8 }}>
                    Your college
                  </div>
                  <div
                    style={{ width: 140, height: 140, marginBottom: 12 }}
                    dangerouslySetInnerHTML={{ __html: generateQrSvg(issuedPayload) }}
                  />
                  <div style={{ fontWeight: 600, fontSize: 15, color: "var(--ink)" }}>{qrModalUser.name}</div>
                  <div className="pill mono uppercase" style={{ fontSize: 11, marginTop: 4 }}>{roleLabel[qrModalUser.role]}</div>
                  {issuedCode && (
                    <div style={{ marginTop: 12, fontSize: 11, color: "var(--mute)" }}>
                      No camera? Type this code
                      <div className="mono" style={{ fontSize: 15, fontWeight: 700, color: "var(--ink)", letterSpacing: 1, marginTop: 2 }}>{issuedCode}</div>
                    </div>
                  )}
                </div>

                <div className="muted" style={{ fontSize: 12, textAlign: "center", maxWidth: 320 }}>
                  This code is shown once. It cannot be displayed again — print it now, or issue a new one later.
                </div>
              </div>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}

/**
 * A new sign-in for someone at the college. They start with the password
 * `<username>123`. A teacher's account is tied to their teacher record (by the
 * server's own id, so it is read from /api/teachers) so they see their own week.
 */
function AddAccount({ onClose }: { onClose: () => void }) {
  const { snap, saveEntity, toast } = useStore();
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [role, setRole] = useState<Role>("registrar");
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
    if (!saving || !made) return;
    toast(`Account made for ${made.name}. First password: ${made.username}123`, "ok");
    onClose();
  }, [saving, made, onClose, toast]);

  if (!snap) return null;

  const save = async () => {
    setError(null);
    if (!name.trim()) return setError("Write their name.");
    if (!/^[a-z][a-z0-9.-]*$/.test(user)) return setError("Username: small letters, numbers, dots or dashes, starting with a letter.");
    if (made) return setError(`“${user}” is already taken.`);
    if (role === "teacher" && !teacherId) return setError("Choose which teacher this account is for.");
    const draft: User = {
      id: `new-${Date.now()}`, username: user, name: name.trim(), email: "", role,
      passwordHash: "", mustChangePassword: true, teacherId: role === "teacher" ? teacherId : null,
      lastLoginAt: null, active: true, theme: "light",
    };
    setSaving(true);
    await saveEntity("users", [...snap.users, draft], "users.create", `Added ${user} as ${roleLabel[role]}`);
    // Still here after the save: it was refused (the store has said why).
    window.setTimeout(() => setSaving(false), 400);
  };

  const withAccount = new Set(snap.users.map((u) => u.teacherId).filter(Boolean));
  const teachers = [...(staff ?? snap.teachers)].sort((a, b) => a.name.localeCompare(b.name));

  return (
    <Modal
      title="Add account"
      subtitle={`They sign in with this username and the password ${user || "username"}123. Ask them to change it in Settings.`}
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
        <select value={role} onChange={(e) => setRole(e.target.value as Role)}>
          {ROLES.map((r) => <option key={r} value={r}>{roleLabel[r]}</option>)}
        </select>
        <p className="ctl-hint" style={{ margin: "6px 0 0" }}>{roleBlurb[role]}</p>
      </label>
      {role === "teacher" && (
        <label className="field"><span>Teacher</span>
          <select value={teacherId} onChange={(e) => setTeacherId(e.target.value)}>
            <option value="">Choose a teacher…</option>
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
