import { useEffect, useState } from "react";
import { driveConfig } from "./uploadApi";

/** Whether the college has set up Google Drive (off until the answer comes, and when it cannot be read). */
export function useDriveEnabled(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let live = true;
    void driveConfig().then((c) => { if (live) setOn(c.enabled); });
    return () => { live = false; };
  }, []);
  return on;
}
