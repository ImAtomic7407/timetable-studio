import type { Request, Response } from "express";

/** A PDF or a picture may open in the page; anything else is always saved. */
const OPENS_INLINE = /^(application\/pdf|image\/)/;

/**
 * Sends a stored file. `?inline=1` opens a PDF or picture in the page instead of
 * saving it. The file can never run as a page of ours (`sandbox`, `nosniff`).
 * `cache` is left out where the router already says how replies are kept.
 */
export function sendFile(req: Request, res: Response, f: { data: Buffer; fileName: string; mimeType: string }, cache?: string) {
  const inline = req.query.inline === "1" && OPENS_INLINE.test(f.mimeType);
  res.set({
    "Content-Type": f.mimeType,
    "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(f.fileName)}`,
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "sandbox",
    ...(cache ? { "Cache-Control": cache } : {}),
  });
  res.send(f.data);
}

/** `?preview=1` asks for a picture's small copy. */
export const wantsPreview = (req: Request) => req.query.preview === "1";
