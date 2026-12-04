import { Icon } from "../../ui/Icon";
import type { CameraStatus } from "./useCamera";

/**
 * A small button under the camera window, for devices with more than one
 * camera (a phone's front and back, a laptop with a plugged-in webcam). One
 * camera, or no camera yet: nothing is shown. With `over` it is a round button
 * on the camera picture itself (sign-in, class scanner), always in reach.
 */
export function CameraSwitch({
  status,
  canSwitch,
  switching,
  onSwitch,
  over = false,
}: {
  status: CameraStatus;
  canSwitch: boolean;
  switching: boolean;
  onSwitch: () => void;
  over?: boolean;
}) {
  if (!canSwitch || (status !== "active" && !switching)) return null;
  if (over) {
    return (
      <button type="button" className="cam-switch-over" onClick={onSwitch} disabled={switching}
        aria-label={switching ? "Switching camera" : "Switch camera"} title="Switch camera">
        <Icon name="swap" size={18} />
      </button>
    );
  }
  return (
    <button type="button" className="btn sm ghost cam-switch" onClick={onSwitch} disabled={switching}>
      <Icon name="swap" size={14} /> {switching ? "Switching…" : "Switch camera"}
    </button>
  );
}
