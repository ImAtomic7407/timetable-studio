import { useEffect, useRef, useState } from "react";
import { onBackHint } from "./back";
import { WORDS } from "./rules";
import "./native.css";

/** The small note after a first back press on the home tab. */
export function BackHint() {
  const [on, setOn] = useState(false);
  const t = useRef(0);
  useEffect(() => onBackHint(() => {
    setOn(true);
    window.clearTimeout(t.current);
    t.current = window.setTimeout(() => setOn(false), 2000);
  }), []);
  return <div className={`x-hint${on ? " show" : ""}`} role="status" aria-live="polite">{on ? WORDS.backHint : ""}</div>;
}
