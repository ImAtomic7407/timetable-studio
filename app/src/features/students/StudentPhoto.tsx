import { useEffect, useRef, useState } from "react";
import { ApiError } from "../../data/api/apiClient";
import { removeStudentPhoto, setStudentPhoto, studentPhoto } from "../../data/api/students";
import { photoProblem, shrinkPhoto } from "./photo";

const sorry = (e: unknown) => (e instanceof Error ? e.message : "That did not work");

/**
 * The student's photo in the student form. The teacher sees it each time this
 * student's code is scanned in class, so a card held up by someone else is
 * caught. Only staff who may see contact details see or change it.
 */
export function StudentPhoto({ studentId, studentName, readOnly, toast }: {
  studentId: string;
  studentName: string;
  readOnly: boolean;
  toast: (text: string, tone?: "ok" | "bad" | "info") => void;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const made = useRef<string | null>(null);

  // One local address at a time; the old one is let go as soon as it is replaced.
  const show = (blob: Blob | null) => {
    if (made.current) URL.revokeObjectURL(made.current);
    made.current = blob ? URL.createObjectURL(blob) : null;
    setUrl(made.current);
  };

  useEffect(() => {
    let gone = false;
    studentPhoto(studentId)
      .then((b) => { if (!gone) { show(b); setState("ready"); } })
      .catch((e) => { if (!gone) setState(e instanceof ApiError && e.status === 404 ? "ready" : "error"); });
    return () => { gone = true; show(null); };
  }, [studentId]);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    const problem = photoProblem(file);
    if (problem) return toast(problem, "bad");
    setBusy(true);
    try {
      const small = await shrinkPhoto(file);
      await setStudentPhoto(studentId, small);
      show(small);
      toast(`Photo of ${studentName} saved`, "ok");
    } catch (e) { toast(sorry(e), "bad"); }
    finally { setBusy(false); if (picker.current) picker.current.value = ""; }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await removeStudentPhoto(studentId);
      show(null);
      toast(`Photo of ${studentName} removed`, "ok");
    } catch (e) { toast(sorry(e), "bad"); }
    finally { setBusy(false); }
  };

  return (
    <fieldset className="form-group">
      <legend>Photo</legend>
      <div className="stu-photo">
        <span className="stu-photo-box">
          {url ? <img src={url} alt={`Photo of ${studentName}`} />
            : <span>{state === "loading" ? "Loading…" : state === "error" ? "Could not load" : "No photo"}</span>}
        </span>
        <div className="stu-photo-side">
          <p className="ctl-hint">Shown to the teacher each time this student’s code is scanned, so they can see the card is theirs. A clear face, like a passport photo.</p>
          {!readOnly && (
            <div className="stu-photo-acts">
              <input ref={picker} type="file" accept="image/*" hidden onChange={(e) => void pick(e.target.files?.[0])} />
              <button type="button" className="btn sm" disabled={busy || state === "loading"} onClick={() => picker.current?.click()}>
                {busy ? "Saving…" : url ? "Change photo" : "Add a photo"}
              </button>
              {url && <button type="button" className="btn ghost sm" disabled={busy} onClick={() => void remove()}>Remove</button>}
            </div>
          )}
        </div>
      </div>
    </fieldset>
  );
}
