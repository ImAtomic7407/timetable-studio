import { useState } from "react";

const TITLE = /^(mr|mrs|ms|miss|dr|prof|sr|fr)\.?$/i;

/** First name for the greeting, past a title ("Ms. Sara" -> "Sara"); never ends in its own full stop. */
export function firstName(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = (words.length > 1 && TITLE.test(words[0]) ? words[1] : words[0]) ?? "";
  return words.length === 1 ? first.replace(/\.$/, "") : first;
}

/**
 * The second step of signing in on a new phone: the date of birth, one date input.
 * `onSubmit` returns the words of a refusal, or null when it went through.
 */
export function BirthStep({ name, onSubmit, onBack, busy }: {
  name: string; onSubmit: (date: string) => void; onBack: () => void; busy?: boolean;
}) {
  const [date, setDate] = useState("");
  return (
    <form
      className="birth-step"
      onSubmit={(e) => { e.preventDefault(); if (date) onSubmit(date); }}
    >
      <p className="lede">Hi {firstName(name)}. Enter your date of birth to carry on.</p>
      <label className="field">
        <span>Date of birth</span>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} autoComplete="bday" required autoFocus />
      </label>
      <button className="btn primary" style={{ width: "100%", justifyContent: "center" }} disabled={busy || !date}>
        {busy ? "Checking…" : "Continue"}
      </button>
      <button type="button" className="btn ghost" style={{ width: "100%", justifyContent: "center", marginTop: 6 }} onClick={onBack}>
        Back
      </button>
    </form>
  );
}

/**
 * Shown on a phone that holds someone's saved sign-in while the college can't be reached.
 * Plain words only: no mention of networks or servers.
 */
export function UnlockStep({ name, usesCard, needsDate, initial = "", onSubmit, onScan, busy, error }: {
  name: string; usesCard: boolean; needsDate: boolean; initial?: string;
  onSubmit: (secret: string, birthDate: string | null) => void; onScan?: () => void; busy?: boolean; error?: string;
}) {
  const [secret, setSecret] = useState(initial);
  const [date, setDate] = useState("");
  return (
    <form
      className="birth-step"
      onSubmit={(e) => { e.preventDefault(); onSubmit(secret, date || null); }}
    >
      <p className="lede">Welcome back, {firstName(name)}.</p>
      {error && <div className="err">{error}</div>}
      <label className="field">
        <span>{usesCard ? "Code on your card" : "Password"}</span>
        <input
          type={usesCard ? "text" : "password"} value={secret} onChange={(e) => setSecret(e.target.value)}
          autoComplete={usesCard ? "off" : "current-password"} spellCheck={false} autoCapitalize={usesCard ? "characters" : "off"}
        />
      </label>
      {needsDate && (
        <label className="field">
          <span>Date of birth</span>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} autoComplete="bday" />
        </label>
      )}
      <button className="btn primary" style={{ width: "100%", justifyContent: "center" }} disabled={busy || !secret}>
        {busy ? "Checking…" : "Sign in"}
      </button>
      {usesCard && onScan && (
        <button type="button" className="btn ghost" style={{ width: "100%", justifyContent: "center", marginTop: 6 }} onClick={onScan}>
          Scan my card
        </button>
      )}
    </form>
  );
}
