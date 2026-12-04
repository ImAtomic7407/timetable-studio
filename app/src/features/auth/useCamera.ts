import { useEffect, useRef, useState, useCallback } from "react";

export type CameraStatus = "off" | "starting" | "active" | "denied" | "unavailable" | "insecure" | "error";

/** Which way a camera looks, as far as the browser says. Laptop webcams usually say nothing. */
export type Facing = "user" | "environment" | "unknown";

type Options = {
  /** The camera to start with when the person has not chosen one: a card reader wants the back one, a face the front. */
  prefer: "user" | "environment";
  /** Remembered choice is per kind of scanner, so a face scan never inherits the card reader's back camera. */
  storageKey: string;
  /** A whole sentence for someone whose camera cannot be used: "You can enter the code below instead." */
  fallback: string;
  /** Runs while the camera is warming up. */
  beforeStart?: () => void;
  ideal?: { width: number; height: number };
};

const remembered = (key: string): string | null => {
  try {
    return localStorage.getItem(`camera:${key}`);
  } catch {
    return null;
  }
};
const remember = (key: string, deviceId: string) => {
  try {
    localStorage.setItem(`camera:${key}`, deviceId);
  } catch {
    /* private window: the choice just is not kept */
  }
};

/** The camera, its start/stop, and switching between the cameras this device has. */
export function useCamera({ prefer, storageKey, fallback, beforeStart, ideal = { width: 1920, height: 1080 } }: Options) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [status, setStatus] = useState<CameraStatus>("off");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [cameras, setCameras] = useState<{ id: string; label: string }[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const [facing, setFacing] = useState<Facing>("unknown");
  const [switching, setSwitching] = useState(false);
  const currentRef = useRef<string | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const beforeStartRef = useRef(beforeStart);
  beforeStartRef.current = beforeStart;

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setStream(null);
    if (videoRef.current) videoRef.current.srcObject = null;
    setStatus("off");
    setErrorMessage(null);
  }, []);

  /** Ask for a stream, weakest constraints last. A refusal is the person's answer, not a constraint problem. */
  const request = useCallback(
    async (deviceId: string | null): Promise<{ media: MediaStream } | { error: { name?: string; message?: string } | null }> => {
      const size = { width: { ideal: ideal.width }, height: { ideal: ideal.height } };
      const half = { width: { ideal: 1280 }, height: { ideal: 720 } };
      const attempts: MediaStreamConstraints[] = deviceId
        ? [{ video: { deviceId: { exact: deviceId }, ...size } }, { video: { deviceId: { exact: deviceId } } }]
        : [
            { video: { facingMode: { ideal: prefer }, ...size } },
            { video: { facingMode: { ideal: prefer }, ...half } },
            { video: true },
          ];
      let last: unknown = null;
      for (const constraints of attempts) {
        try {
          return { media: await navigator.mediaDevices.getUserMedia(constraints) };
        } catch (err) {
          last = err;
          const name = (err as { name?: string }).name;
          if (name === "NotAllowedError" || name === "PermissionDeniedError") break;
        }
      }
      return { error: last as { name?: string; message?: string } | null };
    },
    [ideal.width, ideal.height, prefer],
  );

  /** Open a camera (the remembered one, or the best guess) and note which cameras exist. */
  const open = useCallback(
    async (deviceId: string | null): Promise<boolean> => {
      beforeStartRef.current?.();

      if (!navigator.mediaDevices?.getUserMedia) {
        // A page served over plain HTTP from anything but localhost gets no camera at all.
        const secure = window.isSecureContext;
        setStatus(secure ? "unavailable" : "insecure");
        setErrorMessage(secure ? "This browser does not support camera access." : `Camera access needs HTTPS (or localhost). ${fallback}`);
        return false;
      }

      setStatus("starting");
      setErrorMessage(null);
      // Phones will not open a second camera while the first is running.
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;

      let result = await request(deviceId);
      // A remembered camera may have been unplugged; fall back to the best guess rather than failing.
      if ("error" in result && deviceId && (result.error?.name === "OverconstrainedError" || result.error?.name === "NotFoundError")) {
        result = await request(null);
      }

      if ("error" in result) {
        const error = result.error;
        if (error?.name === "NotAllowedError" || error?.name === "PermissionDeniedError") {
          setStatus("denied");
          setErrorMessage(`Camera permission was denied. Allow it in your browser and try again. ${fallback}`);
        } else if (error?.name === "NotFoundError" || error?.name === "DevicesNotFoundError") {
          setStatus("unavailable");
          setErrorMessage("No camera found on this device.");
        } else {
          setStatus("error");
          setErrorMessage(error?.message || "Could not start the camera.");
        }
        return false;
      }

      const media = result.media;
      const track = media.getVideoTracks()[0];

      // Hold the focus close, where the card or face is. Unsupported on most webcams — ignore.
      try {
        const caps = track.getCapabilities?.() as { focusMode?: string[] } | undefined;
        if (caps?.focusMode?.includes("continuous")) {
          await track.applyConstraints({ advanced: [{ focusMode: "continuous" }] } as unknown as MediaTrackConstraints);
        }
      } catch {
        /* focus control is a bonus, never a requirement */
      }

      const settings = track.getSettings?.() ?? {};
      currentRef.current = settings.deviceId ?? null;
      setCurrent(currentRef.current);
      setFacing(settings.facingMode === "user" || settings.facingMode === "environment" ? settings.facingMode : "unknown");

      // Labels and ids only appear once permission is given, so the list is read after the stream opens.
      try {
        const all = await navigator.mediaDevices.enumerateDevices();
        setCameras(all.filter((d) => d.kind === "videoinput").map((d, i) => ({ id: d.deviceId, label: d.label || `Camera ${i + 1}` })));
      } catch {
        setCameras([]);
      }

      streamRef.current = media;
      setStream(media);
      setStatus("active");
      return true;
    },
    [fallback, request],
  );

  const startCamera = useCallback(() => open(remembered(storageKey)), [open, storageKey]);

  /** Move to the next camera this device has. If it will not open, go back to the one that worked. */
  const switchCamera = useCallback(async () => {
    if (cameras.length < 2) return;
    const at = cameras.findIndex((c) => c.id === currentRef.current);
    const next = cameras[(at + 1) % cameras.length];
    const before = currentRef.current;
    setSwitching(true);
    const ok = await open(next.id);
    if (ok) {
      if (next.id) remember(storageKey, next.id);
    } else if (before) {
      await open(before);
      setErrorMessage("That camera would not open, so the first one is back on.");
    }
    setSwitching(false);
  }, [cameras, open, storageKey]);

  /**
   * Attach the stream in its own effect. Doing it inside startCamera raced the
   * render: the <video> may not exist yet, and a missed assignment left the
   * camera running with a blank box and a decoder that never saw a frame.
   */
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !stream) return;
    video.srcObject = stream;
    video.play().catch(() => {
      /* autoplay refusal — the muted+playsInline video recovers on its own */
    });
    return () => {
      video.srcObject = null;
    };
  }, [stream]);

  // Release the camera when the screen goes away.
  useEffect(() => () => stopCamera(), [stopCamera]);

  return {
    videoRef,
    status,
    errorMessage,
    startCamera,
    stopCamera,
    switchCamera,
    switching,
    /** More than one camera on this device. */
    canSwitch: cameras.length > 1,
    facing,
    current,
  };
}
