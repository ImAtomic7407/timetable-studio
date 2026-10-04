import { useEffect, useRef, useState, useCallback } from "react";
import { decodeQr, warmUpDecoder } from "./qrDecoder";

declare global {
  interface Window {
    BarcodeDetector?: {
      new (options?: { formats: string[] }): {
        detect: (image: ImageBitmapSource) => Promise<{ rawValue: string }[]>;
      };
      getSupportedFormats?: () => Promise<string[]>;
    };
  }
}

export type ScannerStatus =
  | "off"
  | "starting"
  | "active"
  | "denied"
  | "unavailable"
  | "insecure"
  | "error";

/**
 * Longest edge handed to the decoder. Bigger keeps more pixels per module,
 * which is what an angled or distant code needs; 900 costs about 15ms a frame.
 */
const SCAN_EDGE = 900;
/** The middle of the frame, where a held card actually is. */
const CROP = 0.55;

export function useQrScanner(onDecode: (code: string) => void, active: boolean) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [status, setStatus] = useState<ScannerStatus>("off");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const isDecodingRef = useRef(false);

  /** Let the panel scan again after a code was rejected. */
  const resume = useCallback(() => {
    isDecodingRef.current = false;
  }, []);

  const stopCamera = useCallback(() => {
    setStream((current) => {
      current?.getTracks().forEach((t) => t.stop());
      return null;
    });
    if (videoRef.current) videoRef.current.srcObject = null;
    setStatus("off");
    setErrorMessage(null);
    isDecodingRef.current = false;
  }, []);

  const startCamera = useCallback(async () => {
    // Compile the decoder while the camera is warming up, so the very first
    // frame is read as quickly as every frame after it.
    warmUpDecoder();

    if (!navigator.mediaDevices?.getUserMedia) {
      // A page served over plain HTTP from anything but localhost gets no camera at all.
      const secure = window.isSecureContext;
      setStatus(secure ? "unavailable" : "insecure");
      setErrorMessage(
        secure
          ? "This browser does not support camera access."
          : "Camera access needs HTTPS (or localhost). Use the code below instead.",
      );
      return;
    }

    setStatus("starting");
    setErrorMessage(null);

    // Ask for real resolution: at 640x480 a code on a phone screen is too few pixels
    // per module to decode. Fall back through progressively weaker constraints.
    const attempts: MediaStreamConstraints[] = [
      { video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } } },
      { video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } } },
      { video: true },
    ];

    let media: MediaStream | null = null;
    let lastError: unknown = null;
    for (const constraints of attempts) {
      try {
        media = await navigator.mediaDevices.getUserMedia(constraints);
        break;
      } catch (err) {
        lastError = err;
        // A refusal is the user's answer, not a constraint problem — don't retry it.
        const name = (err as { name?: string }).name;
        if (name === "NotAllowedError" || name === "PermissionDeniedError") break;
      }
    }

    if (!media) {
      const error = lastError as { name?: string; message?: string };
      if (error?.name === "NotAllowedError" || error?.name === "PermissionDeniedError") {
        setStatus("denied");
        setErrorMessage("Camera permission was denied. Allow it in your browser, or enter the code below.");
      } else if (error?.name === "NotFoundError" || error?.name === "DevicesNotFoundError") {
        setStatus("unavailable");
        setErrorMessage("No camera found on this device.");
      } else {
        setStatus("error");
        setErrorMessage(error?.message || "Could not start the camera.");
      }
      return;
    }

    // Hold the focus close, where the card is. Unsupported on most webcams — ignore.
    try {
      const track = media.getVideoTracks()[0];
      const caps = track.getCapabilities?.() as { focusMode?: string[] } | undefined;
      if (caps?.focusMode?.includes("continuous")) {
        await track.applyConstraints({ advanced: [{ focusMode: "continuous" }] } as unknown as MediaTrackConstraints);
      }
    } catch {
      /* focus control is a bonus, never a requirement */
    }

    setStream(media);
    setStatus("active");
  }, []);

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

  useEffect(() => {
    if (!active || status !== "active") return;
    const video = videoRef.current;
    if (!video) return;

    let live = true;
    let rafHandle: number | null = null;
    let frameHandle: number | null = null;

    const hit = (value: string | undefined | null) => {
      if (!value || isDecodingRef.current) return false;
      isDecodingRef.current = true;
      onDecode(value);
      return true;
    };

    const nextFrame = (fn: () => void) => {
      if (!live) return;
      if (video.requestVideoFrameCallback) {
        frameHandle = video.requestVideoFrameCallback(fn);
      } else {
        rafHandle = requestAnimationFrame(fn);
      }
    };

    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });

    /** Copy part of the live frame out of the video, ready for the decoder. */
    const grab = (crop: number): ImageData | null => {
      if (!ctx || video.readyState < 2) return null;
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      if (!vw || !vh) return null;

      const sw = Math.floor(vw * crop);
      const sh = Math.floor(vh * crop);
      const sx = Math.floor((vw - sw) / 2);
      const sy = Math.floor((vh - sh) / 2);

      const scale = Math.min(1, SCAN_EDGE / Math.max(sw, sh));
      canvas.width = Math.max(1, Math.floor(sw * scale));
      canvas.height = Math.max(1, Math.floor(sh * scale));
      ctx.drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
      return ctx.getImageData(0, 0, canvas.width, canvas.height);
    };

    /**
     * Every frame gets read twice: the whole view, which finds a code held
     * anywhere, and a centre crop at full sensor resolution, which gives a
     * small or distant code the pixels per module it needs. These used to
     * alternate frames — halving the chances on a code the person is only
     * holding still for a second.
     */
    const scanFrame = async (): Promise<void> => {
      for (const crop of [1, CROP]) {
        if (!live || isDecodingRef.current) return;
        const img = grab(crop);
        if (!img) return;
        const value = await decodeQr(img);
        if (value && hit(value)) return;
      }
    };

    // The operating system's own detector, where the browser really has one:
    // on a Mac that is the same Vision engine the Camera app uses, and it is
    // very good at a code held at an angle. It goes first, and ZXing still sees
    // the frame when it finds nothing — the two fail on different things.
    let detector: { detect: (i: ImageBitmapSource) => Promise<{ rawValue: string }[]> } | null = null;

    /**
     * The frame clock never stops while the panel is open. It used to return
     * without rescheduling once a code had been read, so the loop was dead by
     * the time resume() cleared the latch two seconds later: one unrecognised
     * card and the preview kept running while nothing was ever scanned again.
     * Now a latched scanner simply idles a frame and picks straight back up.
     */
    const loop = async () => {
      if (!live) return;
      if (!isDecodingRef.current) {
        if (detector && video.readyState >= 2) {
          try {
            const found = await detector.detect(video);
            if (found.length) hit(found[0].rawValue);
          } catch {
            // Some browsers expose the API and then throw on every frame.
            detector = null;
          }
        }
        if (!isDecodingRef.current) await scanFrame();
      }
      nextFrame(loop);
    };

    void (async () => {
      try {
        const formats = (await window.BarcodeDetector?.getSupportedFormats?.()) ?? [];
        if (formats.includes("qr_code") && window.BarcodeDetector) {
          detector = new window.BarcodeDetector({ formats: ["qr_code"] });
        }
      } catch {
        detector = null;
      }
      nextFrame(loop);
    })();

    return () => {
      live = false;
      if (rafHandle !== null) cancelAnimationFrame(rafHandle);
      if (frameHandle !== null) video.cancelVideoFrameCallback?.(frameHandle);
    };
  }, [active, status, onDecode]);

  useEffect(() => {
    if (!active) stopCamera();
  }, [active, stopCamera]);

  // Release the camera when the sign-in screen goes away.
  useEffect(() => () => stopCamera(), [stopCamera]);

  return { videoRef, status, errorMessage, startCamera, stopCamera, resume };
}
