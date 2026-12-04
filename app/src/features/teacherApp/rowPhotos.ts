import { useEffect, useState } from "react";
import { apiRequest } from "../../data/api/apiClient";
import { isNative } from "../../native/platform";
import { photoUrl } from "../../native/photos";
import { classAttendanceApi } from "./classAttendance";

/**
 * Small student photos for a register: each row and the scanner strip. The
 * phone already holds them (native/photos.ts, kept with the class lists); a
 * browser asks for the same small ones, 20 at a time, only for students on
 * this teacher's own lists. No photo: the frame shows initials.
 */

/** The server answers at most 20 students in one call (backend services/pack.ts). */
export const PHOTOS_PER_CALL = 20;

/** The students worth asking about, split into calls. */
export function photoBatches(ids: string[], size = PHOTOS_PER_CALL): string[][] {
  const unique = [...new Set(ids.filter(Boolean))];
  const out: string[][] = [];
  for (let i = 0; i < unique.length; i += size) out.push(unique.slice(i, i + size));
  return out;
}

type Small = { id: string; v: string; jpeg: string };

const jpegUrl = (base64: string) =>
  URL.createObjectURL(new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], { type: "image/jpeg" }));

/** Picture addresses for the students with a photo on file, keyed by student id. */
export function useRowPhotos(students: { studentId: string; hasPhoto: boolean }[]): Map<string, string> {
  const [urls, setUrls] = useState<Map<string, string>>(() => new Map());
  const key = students.filter((s) => s.hasPhoto).map((s) => s.studentId).sort().join(",");
  useEffect(() => {
    const ids = key ? key.split(",") : [];
    let gone = false;
    const made: string[] = [];
    const add = (id: string, url: string) => { if (!gone) setUrls((m) => new Map(m).set(id, url)); };
    void (async () => {
      if (isNative()) {
        // Kept on the phone: photos.ts owns these addresses.
        for (const id of ids) { const url = await photoUrl(id); if (url) add(id, url); }
        return;
      }
      for (const batch of photoBatches(ids)) {
        try {
          const r = await apiRequest<{ photos: Small[] }>(`/api/pack/photos?ids=${batch.map(encodeURIComponent).join(",")}`);
          if (gone) return;
          for (const p of r.photos) { const url = jpegUrl(p.jpeg); made.push(url); add(p.id, url); }
        } catch {
          return; // no photos: initials
        }
      }
    })();
    return () => { gone = true; for (const u of made) URL.revokeObjectURL(u); setUrls(new Map()); };
  }, [key]);
  return urls;
}

/** One student's photo for the scanner strip: the phone's small one when it holds it, else the register's. */
export function useStudentPhoto(sheetId: string, studentId: string | null): string | null {
  const [url, setUrl] = useState<{ of: string; url: string } | null>(null);
  useEffect(() => {
    if (!studentId) return;
    let made: string | null = null;
    let gone = false;
    void (async () => {
      const kept = await photoUrl(studentId);
      if (gone) return;
      if (kept) { setUrl({ of: studentId, url: kept }); return; }
      try {
        const blob = await classAttendanceApi.photo(sheetId, studentId);
        if (gone) return;
        made = URL.createObjectURL(blob);
        setUrl({ of: studentId, url: made });
      } catch {
        // No photo: the frame shows the student's initials.
      }
    })();
    return () => { gone = true; if (made) URL.revokeObjectURL(made); setUrl(null); };
  }, [sheetId, studentId]);
  return url && url.of === studentId ? url.url : null;
}
