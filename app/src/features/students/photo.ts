/**
 * A student's photo is kept small: made in the browser before it is sent, the
 * longest side at most PHOTO_SIDE pixels, as a JPEG. The server takes up to
 * 300 KB and only JPEG, PNG or WebP (backend `services/studentPhotos.ts`).
 */
export const PHOTO_SIDE = 480;
export const PHOTO_MAX_BYTES = 300 * 1024;
/** A picture straight off a phone camera is fine; anything bigger is not a photo of a person. */
const PICKED_MAX_BYTES = 25 * 1024 * 1024;

/** The size to draw a w×h picture at so its longest side is at most `max`; never made bigger. */
export function fitInside(w: number, h: number, max = PHOTO_SIDE): { w: number; h: number } {
  const k = Math.min(1, max / Math.max(w, h, 1));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

/** Why a picked file can't be used as a photo, or null when it can. */
export function photoProblem(file: { type: string; size: number }): string | null {
  if (!/^image\/(jpeg|png|webp|heic|heif|gif|bmp)$/.test(file.type)) return "Choose a picture (JPEG, PNG or WebP).";
  if (file.size > PICKED_MAX_BYTES) return "That picture is too big. Choose a smaller one.";
  return null;
}

/** The picked picture made small, as a JPEG under the server's limit. */
export async function shrinkPhoto(file: Blob): Promise<Blob> {
  const img = await createImageBitmap(file, { imageOrientation: "from-image" });
  const { w, h } = fitInside(img.width, img.height);
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  const g = canvas.getContext("2d");
  if (!g) throw new Error("This browser cannot make the photo smaller.");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, w, h);
  g.drawImage(img, 0, 0, w, h);
  img.close();
  for (const q of [0.86, 0.72, 0.58]) {
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", q));
    if (blob && blob.size <= PHOTO_MAX_BYTES) return blob;
  }
  throw new Error("The photo is still too big after making it smaller. Choose another picture.");
}
