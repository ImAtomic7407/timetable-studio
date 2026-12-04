import { apiRawGet } from "../data/api/apiClient";
import { isAway } from "./reach";
import { keepsCopy } from "./platform";
import { db } from "./store";
import { onLock, openKey, seal, unseal } from "./vault";

/**
 * Small pictures of the students on a teacher's class lists, kept sealed in the
 * "photos" store (a teacher's phone only). They are fetched in the background,
 * two requests at a time and only while the app is on the screen. A picture of
 * a student no longer on the lists is deleted.
 */

const AT_A_TIME = 2;
const IDS_PER_CALL = 20;
type Sealed = { iv: Uint8Array; ct: ArrayBuffer };
type Kept = { v: string; jpeg: string };
type ClassList = { students: { id: string; photo: string | null }[] }[];

const visible = () => typeof document === "undefined" || document.visibilityState === "visible";

/** Delete pictures of students who are not on the lists, then fetch the ones that are missing or changed. */
export async function syncPhotos(classes?: ClassList): Promise<void> {
  if (!keepsCopy() || !(await openKey())) return;
  const list = classes ?? (await (await import("./pack")).packPart<ClassList>("classes"));
  if (!list) return;
  const wanted = new Map<string, string>(); // id -> version
  for (const c of list) for (const s of c.students) if (s.photo) wanted.set(s.id, s.photo);

  const store = await db();
  const have = new Map<string, string>();
  for (const id of (await store.getAllKeys("photos")) as string[]) {
    if (!wanted.has(id)) { await store.delete("photos", id); continue; }
    const rec = (await store.get("photos", id)) as Sealed | undefined;
    try { have.set(id, rec ? ((await unseal(rec)) as Kept).v : ""); } catch { await store.delete("photos", id); }
  }
  const need = [...wanted].filter(([id, v]) => have.get(id) !== v).map(([id]) => id);
  const batches: string[][] = [];
  for (let i = 0; i < need.length; i += IDS_PER_CALL) batches.push(need.slice(i, i + IDS_PER_CALL));

  let next = 0;
  const worker = async () => {
    while (next < batches.length) {
      if (!visible() || isAway() || !(await openKey())) return;
      const ids = batches[next++];
      try {
        const res = await apiRawGet(`/api/pack/photos?ids=${ids.map(encodeURIComponent).join(",")}`);
        if (!res.ok) continue;
        const { photos } = (await res.json()) as { photos: { id: string; v: string; jpeg: string }[] };
        for (const p of photos) if (wanted.has(p.id)) await store.put("photos", await seal({ v: p.v, jpeg: p.jpeg } satisfies Kept), p.id);
      } catch {
        return; // the next pack refresh tries again
      }
    }
  };
  await Promise.all(Array.from({ length: AT_A_TIME }, worker));
}

const urls = new Map<string, { v: string; url: string }>();

// Pictures already opened are let go when the phone's copy closes or the person signs out.
onLock(() => {
  for (const { url } of urls.values()) URL.revokeObjectURL(url);
  urls.clear();
});

/** A picture address for a student on the lists, or null when the phone holds none. */
export async function photoUrl(studentId: string): Promise<string | null> {
  if (!keepsCopy() || !(await openKey())) return null;
  const rec = (await (await db()).get("photos", studentId)) as Sealed | undefined;
  if (!rec) return null;
  let kept: Kept;
  try { kept = (await unseal(rec)) as Kept; } catch { return null; }
  const old = urls.get(studentId);
  if (old?.v === kept.v) return old.url;
  if (old) URL.revokeObjectURL(old.url);
  const bytes = Uint8Array.from(atob(kept.jpeg), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: "image/jpeg" }));
  urls.set(studentId, { v: kept.v, url });
  return url;
}
