import { useState } from "react";
import { useStore } from "../../store/store";

export function ForcePassword() {
  const { changePassword, effectiveUser, signOut } = useStore();
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const mismatch = a.length > 0 && b.length > 0 && a !== b;

  return (
    <div className="signin">
      <div className="signin-card">
        <h1>Choose a new password</h1>
        <p className="lede">
          {effectiveUser?.name}, your password was reset by an administrator. Pick your own before you carry on.
        </p>
        <label className="field"><span>New password</span>
          <input autoFocus type="password" value={a} onChange={(e) => setA(e.target.value)} /></label>
        <label className="field"><span>Again</span>
          <input type="password" value={b} onChange={(e) => setB(e.target.value)} /></label>
        {mismatch && <div className="err">Those do not match.</div>}
        <button className="btn primary" style={{ width: "100%", justifyContent: "center" }}
                disabled={a.length < 8 || a !== b}
                onClick={() => changePassword(a)}>
          Set password
        </button>
        <button className="btn ghost" style={{ width: "100%", justifyContent: "center", marginTop: 8 }}
                onClick={signOut}>Sign out instead</button>
        <div className="hint">At least 8 characters. It is hashed before it is stored.</div>
      </div>
    </div>
  );
}
