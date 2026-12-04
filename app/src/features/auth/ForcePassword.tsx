import { useState, type FormEvent } from "react";
import { useStore } from "../../store/store";
import { apiRequest, SessionExpiredError } from "../../data/api/apiClient";
import { isBackendDomain } from "../../data/domains/registry";
import { passwordProblem } from "../admin/password";
import { BrandLoop } from "./BrandLoop";

/**
 * A new account, a reset one, or one still on an easy password: the server
 * lets the session do nothing until the person picks their own. The password
 * they were just given is asked again, as the server wants it.
 */
export function ForcePassword() {
  const { changePassword, passwordChosen, effectiveUser, signOut } = useStore();
  // Whether accounts live on the server is a setting of the app, not of this moment's
  // token: a sign-in that ends while this page is open must not fall back to a
  // change kept only in this browser while the server still holds the old password.
  const onServer = isBackendDomain("auth");
  const [given, setGiven] = useState("");
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const bad = onServer ? passwordProblem(given, a, b) : passwordProblem("-", a, b);
    setMsg(bad);
    if (bad || busy) return;
    setBusy(true);
    try {
      if (onServer) {
        await apiRequest<void>("/api/auth/me/password", { method: "POST", body: JSON.stringify({ current: given, next: a }) });
        passwordChosen();
      } else {
        await changePassword(a);
      }
    } catch (err) {
      setMsg(err instanceof SessionExpiredError
        ? "Your sign-in has ended. Sign out, then sign in again with the password you were given."
        : err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  // The same frame as the sign-in page (brand panel, then the form centred in its
  // own column): .signin is a two-column grid and needs both children.
  return (
    <div className="signin" data-ui-app="signin" data-ui-place="password">
      <BrandLoop />
      <div className="signin-form">
      <form className="signin-card" onSubmit={submit}>
        <h1>Choose your own password</h1>
        <p className="lede">{effectiveUser?.name}, choose a password only you know.</p>
        {onServer && (
          <label className="field"><span>Password you were given</span>
            <input autoFocus type="password" autoComplete="current-password" value={given} onChange={(e) => setGiven(e.target.value)} /></label>
        )}
        <label className="field"><span>New password</span>
          <input autoFocus={!onServer} type="password" autoComplete="new-password" value={a} onChange={(e) => setA(e.target.value)} /></label>
        <label className="field"><span>Again</span>
          <input type="password" autoComplete="new-password" value={b} onChange={(e) => setB(e.target.value)} /></label>
        {msg && <div className="err">{msg}</div>}
        <button type="submit" className="btn primary" style={{ width: "100%", justifyContent: "center" }} disabled={busy}>
          {busy ? "Saving…" : "Set password"}
        </button>
        <button type="button" className="btn ghost" style={{ width: "100%", justifyContent: "center", marginTop: 8 }}
                onClick={signOut}>Sign out instead</button>
        <div className="hint">At least 8 characters, and not your username with numbers after it.</div>
      </form>
      </div>
    </div>
  );
}
