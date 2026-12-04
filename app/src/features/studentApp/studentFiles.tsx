import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { FileList, type FileCopy } from "../files/FileList";
import { openFile } from "../files/openFile";
import type { FileOut } from "../files/types";
import type { PostRef, StudentApi } from "./studentApi";

type Ctx = {
  /** The address of a picture's copy once it has arrived, else null. */
  urlFor: (id: string, copy: FileCopy) => string | null;
  /** Start fetching a picture's copy (once). */
  ensure: (post: PostRef, id: string, copy: FileCopy) => void;
  /** Open a file (in the page when it can be) or, with `save`, save it. */
  open: (post: PostRef, f: FileOut, save?: boolean) => void;
};
const Files = createContext<Ctx | null>(null);

/**
 * Where a student's pictures and files come from. Every picture is fetched with the student's own sign-in
 * (a plain image address would carry none) and turned into an address the page can show; the addresses are
 * let go when the student leaves.
 */
export function StudentFilesProvider({ api, onError, children }: { api: StudentApi; onError: (message: string) => void; children: ReactNode }) {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const asked = useRef(new Set<string>());
  const made = useRef(new Set<string>());
  const live = useRef(true);
  const apiRef = useRef(api);
  apiRef.current = api;
  const errRef = useRef(onError);
  errRef.current = onError;

  useEffect(() => {
    live.current = true;
    const owned = made.current;
    return () => { live.current = false; for (const u of owned) URL.revokeObjectURL(u); owned.clear(); };
  }, []);
  // A different student's view (or a new sign-in) never shows the last one's pictures.
  useEffect(() => { asked.current.clear(); setUrls({}); for (const u of made.current) URL.revokeObjectURL(u); made.current.clear(); }, [api]);

  const ensure = useCallback((post: PostRef, id: string, copy: FileCopy) => {
    const key = `${id}:${copy}`;
    if (asked.current.has(key)) return;
    asked.current.add(key);
    const from = apiRef.current;
    void from.file(post, id, { inline: true, preview: copy === "preview" }).then((blob) => {
      if (!live.current || from !== apiRef.current) return;
      const url = URL.createObjectURL(blob);
      made.current.add(url);
      setUrls((u) => ({ ...u, [key]: url }));
    }).catch(() => { asked.current.delete(key); /* the badge stays; the next look tries again */ });
  }, []);

  const open = useCallback((post: PostRef, f: FileOut, save = false) => {
    const inline = !save && (f.mimeType === "application/pdf" || f.mimeType.startsWith("image/"));
    openFile((how) => apiRef.current.file(post, f.id, { inline: how }), f.name, inline)
      .catch((e) => errRef.current(e instanceof Error ? e.message : "Could not open the file"));
  }, []);

  const value = useMemo<Ctx>(() => ({ urlFor: (id, copy) => urls[`${id}:${copy}`] ?? null, ensure, open }), [urls, ensure, open]);
  return <Files.Provider value={value}>{children}</Files.Provider>;
}

/** The files of one post (material or homework) with the student's own way of fetching them. */
export function StudentFiles({ post, files }: { post: PostRef; files: FileOut[] | undefined }) {
  const ctx = useContext(Files);
  const fetchCopy = ctx?.ensure;
  const ensure = useCallback((id: string, copy: FileCopy) => fetchCopy?.(post, id, copy), [fetchCopy, post.area, post.id]);
  if (!files?.length) return null;
  return (
    <FileList
      files={files}
      urlFor={(id, copy) => ctx?.urlFor(id, copy) ?? null}
      ensure={ctx ? ensure : undefined}
      onOpen={(f, save) => ctx?.open(post, f, save)}
    />
  );
}

/** A file that would not open or save: its own line, closed by the student (the page itself is fine, so no Try again). */
export function FileProblem({ text, onClose }: { text: string | null; onClose: () => void }) {
  if (!text) return null;
  return <p className="s-error" role="alert">{text} <button type="button" className="s-link" onClick={onClose}>Close</button></p>;
}
