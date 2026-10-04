import { useEffect, useState } from "react";

/**
 * The loading screen. The same markup is written into index.html, so a refresh
 * shows it before any script runs; its styles live there too.
 */
export function Boot({ leaving = false }: { leaving?: boolean }) {
  return (
    <div className={`boot${leaving ? " leaving" : ""}`} role="status" aria-label="Loading Timetable Studio" aria-hidden={leaving || undefined}>
      <div className="boot-in">
        <span className="boot-seal">T</span>
        <span className="boot-name">Timetable Studio</span>
        <span className="boot-track"><i /></span>
      </div>
    </div>
  );
}

/** Keeps the loader over the first real screen for a moment, then fades it away. */
export function BootFade() {
  const [gone, setGone] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setGone(true), 340);
    return () => clearTimeout(t);
  }, []);
  return gone ? null : <Boot leaving />;
}

/** Which side was open last, so the next refresh loads in the right colours. */
export function useSide(side: "teacher" | "office") {
  useEffect(() => {
    if (side === "teacher") document.documentElement.dataset.side = "teacher";
    else delete document.documentElement.dataset.side;
    try { localStorage.setItem("tts.side", side); } catch { /* private window */ }
  }, [side]);
}
