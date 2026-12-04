import { FILE_KINDS, MAX_PREVIEW_BYTES, PREVIEW_SIDE, kindOf } from "@core";

/**
 * A picture's small copy for lists: longest side 480 px, JPEG, at most 150 KB. The browser draws it;
 * the server only checks it. A failure here is never an error: the post goes and students see the
 * file's badge instead (spec 2026-11-25, "Students").
 */

/** Scale to fit the longest side in `max`; never makes a small picture bigger. */
export function previewSize(w: number, h: number, max = PREVIEW_SIDE): { w: number; h: number } {
  const longest = Math.max(w, h);
  if (longest <= max) return { w, h };
  const scale = max / longest;
  return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) };
}

/** What draws the picture; replaced in tests. */
export type PreviewIo = {
  open(file: File): Promise<{
    w: number; h: number;
    encode(w: number, h: number, quality: number): Promise<Blob | null>;
    close(): void;
  }>;
};

const QUALITIES = [0.8, 0.7, 0.6, 0.5];

/** The browser's own drawing, or null where there is none (a test, an old browser). */
function browserIo(): PreviewIo | null {
  if (typeof createImageBitmap !== "function" || typeof document === "undefined") return null;
  return {
    async open(file) {
      const bitmap = await createImageBitmap(file);
      return {
        w: bitmap.width, h: bitmap.height,
        encode: (w, h, quality) => new Promise<Blob | null>((resolve) => {
          const canvas = document.createElement("canvas");
          canvas.width = w; canvas.height = h;
          const ctx = canvas.getContext("2d");
          if (!ctx) { resolve(null); return; }
          ctx.drawImage(bitmap, 0, 0, w, h);
          canvas.toBlob((b) => resolve(b), "image/jpeg", quality);
        }),
        close: () => bitmap.close(),
      };
    },
  };
}

/** The small copy of a picture file, or null when it is not a picture or anything goes wrong. Never throws. */
export async function makePreview(file: File, io: PreviewIo | null = browserIo()): Promise<Blob | null> {
  const kind = kindOf(file.name);
  if (!kind || !FILE_KINDS[kind].picture || !io) return null;
  let opened: Awaited<ReturnType<PreviewIo["open"]>> | null = null;
  try {
    opened = await io.open(file);
    const { w, h } = previewSize(opened.w, opened.h);
    for (const q of QUALITIES) {
      const blob = await opened.encode(w, h, q);
      if (blob && blob.size > 0 && blob.size <= MAX_PREVIEW_BYTES) return blob;
    }
    return null;
  } catch {
    return null;
  } finally {
    try { opened?.close(); } catch { /* nothing to free */ }
  }
}
