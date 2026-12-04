import { useCallback, useEffect, useState } from "react";
import { postKey } from "@core";
import { isWaitingUpload, postOrKeep } from "../../native/outbox";
import { draftFiles } from "../files/draftRows";
import { useStore } from "../../store/store";
import { useLive } from "../../data/api/live";
import { useTeacher } from "./TeacherApp";
import { materialApi, serverSession } from "./teacherApi";
import { FilePicker } from "../files/FilePicker";
import { PostFiles } from "../files/PostFiles";
import { attemptSignature, readyToSend, savedRows, type Picked } from "../files/picked";
import { openFile } from "../files/openFile";
import { uploadNew } from "../files/uploadApi";
import { useAttempt } from "../files/useAttempt";
import { useDriveEnabled } from "../files/useDriveEnabled";
import {
  MAX_NOTE, MAX_TITLE, audienceText, materialBody, materialPost, shareProblem, titleFromFile, withMaterial,
  type Material, type TeachingClass,
} from "./material";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const day = (iso: string) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

/** The teacher's study material: share a file with chosen classes, then rename, change who sees it, replace or delete it. */
export function TeacherMaterial() {
  const { impersonating } = useStore();
  const { say } = useTeacher();
  const on = serverSession() && !impersonating;
  const [classes, setClasses] = useState<TeachingClass[] | null>(null);
  const [list, setList] = useState<Material[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!on) return;
    try {
      const [c, l] = await Promise.all([materialApi.classes(), materialApi.list()]);
      setClasses(c); setList(l); setError(null);
    } catch (e) { setError(errText(e)); }
  }, [on]);
  useEffect(() => { void load(); }, [load]);
  useLive(["materials"], () => { void load(); });

  const put = (m: Material) => setList((l) => withMaterial(l ?? [], m));

  return (
    <div className="tpage"><div className="tpage-in">
      <h1 className="pt">Study material</h1>
      {!on
        ? <div className="t-empty"><b>{impersonating ? "Material stays with its teacher" : "Not connected to the college server"}</b>
            {impersonating ? `Only ${impersonating.name} can share and change their material.` : "Sign in on the college server to share material."}</div>
        : error && !classes
          ? <p className="err" role="alert">{error}</p>
          : !classes || !list
            ? <p className="signed">Loading…</p>
            : classes.length === 0
              ? <div className="t-empty"><b>No classes yet</b></div>
              : <>
                  <ShareForm classes={classes} onShared={(how, m) => { void load(); say(how === "kept"
                    ? { title: "Ready to send", body: `${m.title} goes to ${audienceText(m.classIds, classes)} by itself as soon as it can.` }
                    : { title: "Shared", body: `${m.title} is now visible to ${audienceText(m.classIds, classes)}.` }); }} />
                  <section className="mat-list" aria-labelledby="mat-h">
                    <h2 id="mat-h">Shared by you{list.length ? <span className="mat-n">{list.length}</span> : null}</h2>
                    {list.length === 0
                      ? <div className="t-empty"><b>Nothing shared yet</b></div>
                      : <ul className="tpanel mat-rows">
                          {list.map((m) => (
                            <MaterialRow key={m.id} m={m} classes={classes} say={say}
                              onChanged={put}
                              onRemoved={(id) => { setList((l) => (l ?? []).filter((x) => x.id !== id)); say({ title: "Deleted", body: `${m.title} is gone for everyone.` }); }} />
                          ))}
                        </ul>}
                  </section>
                </>}
    </div></div>
  );
}

/** Tick the classes that may see a file. */
export function ClassPicker({ classes, value, onChange, legend }: { classes: TeachingClass[]; value: string[]; onChange: (ids: string[]) => void; legend: string }) {
  // A class the teacher no longer teaches can stay ticked on an old file but is not offered again.
  const all = classes.every((c) => value.includes(c.id));
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  return (
    <fieldset className="mat-pick">
      <legend>{legend}</legend>
      {classes.length > 1 && (
        <label className="mat-class all"><input type="checkbox" checked={all} onChange={() => onChange(all ? [] : classes.map((c) => c.id))} />
          <span><b>All my classes</b></span></label>
      )}
      <div className="mat-classes">
        {classes.map((c) => (
          <label key={c.id} className="mat-class">
            <input type="checkbox" checked={value.includes(c.id)} onChange={() => toggle(c.id)} />
            <span><b>{c.name}</b><small>{c.subjects.join(", ")}</small></span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function ShareForm({ classes, onShared }: { classes: TeachingClass[]; onShared: (how: "sent" | "kept", about: { title: string; classIds: string[] }) => void }) {
  const [list, setList] = useState<Picked[]>([]);
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [ids, setIds] = useState<string[]>(() => (classes.length === 1 ? [classes[0].id] : []));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const drive = useDriveEnabled();
  const attempt = useAttempt();

  const problem = shareProblem({ picked: list, title, note, classIds: ids });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (problem || busy) return;
    setBusy(true); setErr(null);
    try {
      // The files go up first, each under a key made from this try; sending the same form again
      // after a lost reply gives the same keys, so nothing is stored twice. When the college cannot
      // be reached, the phone keeps the whole post and sends it by itself.
      const key = attempt(attemptSignature({ title, note, ids }, list));
      const d = { title, note, classIds: ids, picked: list };
      const label = classes.filter((c) => ids.includes(c.id)).map((c) => c.name).join(", ");
      const how = await postOrKeep(materialPost(d, draftFiles(list), label), undefined, key);
      onShared(how, { title: materialBody(d, []).title, classIds: ids });
      setList([]); setTitle(""); setNote(""); setIds(classes.length === 1 ? [classes[0].id] : []);
    } catch (x) { setErr(errText(x)); }
    finally { setBusy(false); }
  };

  return (
    <form className="tpanel mat-share" onSubmit={submit} aria-label="Share files">
      <FilePicker value={list} onChange={setList} needOne driveEnabled={drive} />
      <div className="mat-fields">
        <label>Title
          <input type="text" value={title} maxLength={MAX_TITLE} placeholder={list[0] ? titleFromFile(list[0].name) : ""} onChange={(e) => setTitle(e.target.value)} /></label>
        <label>Note
          <input type="text" value={note} maxLength={MAX_NOTE} placeholder="Read before Friday’s class" onChange={(e) => setNote(e.target.value)} /></label>
      </div>
      <ClassPicker classes={classes} value={ids} onChange={setIds} legend="Who can see it" />
      <div className="mat-go">
        {err ? <p className="err" role="alert">{err}</p> : list.length > 0 && problem ? <p className="signed">{problem}</p> : <span />}
        <button className="tb primary" type="submit" disabled={!!problem || busy}>{busy ? "Sharing…" : "Share"}</button>
      </div>
    </form>
  );
}

/** Changing a post: its texts, who sees it, and its files (add, take one away, change a caption). */
function MaterialEdit({ m, offered, onChanged, onCancel }: {
  m: Material; offered: TeachingClass[]; onChanged: (m: Material) => void; onCancel: () => void;
}) {
  const [draft, setDraft] = useState({ title: m.title, note: m.note, ids: m.classIds });
  const [list, setList] = useState<Picked[]>(() => savedRows(m.files));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const drive = useDriveEnabled();
  const attempt = useAttempt();
  const problem = !draft.title.trim() ? "Give it a title." : readyToSend(list, true) ?? (!draft.ids.length ? "Choose who can see it." : null);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (problem || busy) return;
    setBusy(true); setErr(null);
    try {
      const key = attempt(attemptSignature({ ...draft, id: m.id }, list));
      const refs = await uploadNew(list, key);
      onChanged(await materialApi.update(m.id, { title: draft.title.trim(), note: draft.note.trim(), classIds: draft.ids, files: refs }, postKey(key)));
    } catch (x) { setErr(errText(x)); }
    finally { setBusy(false); }
  };

  return (
    <form className="mat-edit" onSubmit={save} aria-label={`Change ${m.title}`}>
      <div className="mat-fields">
        <label>Title <input type="text" value={draft.title} maxLength={MAX_TITLE} onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></label>
        <label>Note <input type="text" value={draft.note} maxLength={MAX_NOTE} onChange={(e) => setDraft({ ...draft, note: e.target.value })} /></label>
      </div>
      <FilePicker value={list} onChange={setList} needOne driveEnabled={drive} />
      <ClassPicker classes={offered} value={draft.ids} onChange={(ids) => setDraft({ ...draft, ids })} legend="Who can see it" />
      <div className="mat-go">
        {err ? <p className="err" role="alert">{err}</p> : problem ? <p className="signed">{problem}</p> : <span />}
        <span className="mat-btns">
          <button type="button" className="tb quiet" onClick={onCancel}>Cancel</button>
          <button type="submit" className="tb primary" disabled={!!problem || busy}>{busy ? "Saving…" : "Save"}</button>
        </span>
      </div>
    </form>
  );
}

export function MaterialRow({ m, classes, onChanged, onRemoved }: {
  m: Material; classes: TeachingClass[]; onChanged: (m: Material) => void; onRemoved: (id: string) => void;
  say: (t: { title: string; body?: string }) => void;
}) {
  const [mode, setMode] = useState<"view" | "edit" | "delete">("view");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // Kept in the outbox until the college takes it: its files can be opened or it deleted, not changed yet.
  const waiting = isWaitingUpload(m);

  const run = async (what: string, fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(what); setErr(null);
    try { await fn(); } catch (x) { setErr(errText(x)); } finally { setBusy(null); }
  };

  const open = (f: { id: string; name: string }, inline: boolean) =>
    void run(`${inline ? "view" : "save"}:${f.id}`, () => openFile((i) => materialApi.file(m.id, f.id, i), f.name, inline));

  // Classes offered when editing: the ones taught now, plus any already chosen that are not taught any more.
  const offered: TeachingClass[] = [...classes, ...m.classIds.filter((id) => !classes.some((c) => c.id === id)).map((id) => ({ id, name: m.classNameOf?.[id] ?? id, year: 0, stream: "", subjects: [] }))];

  return (
    <li className="mat-item">
      {mode === "edit" ? (
        <MaterialEdit m={m} offered={offered} onCancel={() => setMode("view")} onChanged={(next) => { onChanged(next); setMode("view"); }} />
      ) : (
        <>
          <div className="mat-main">
            <h3>{m.title}</h3>
            <p className="mat-meta">{m.files.length > 1 ? `${m.files.length} files · ` : ""}{waiting ? "Waiting to send" :`shared ${day(m.createdAt)}`}</p>
            {m.note && <p className="mat-note">{m.note}</p>}
            <p className="mat-for"><span>For</span> {audienceText(m.classIds, classes, m.classNameOf)}</p>
          </div>
          <PostFiles files={m.files} busy={busy} onOpen={open} />
          {mode === "delete" ? (
            <div className="mat-confirm" role="group" aria-label={`Delete ${m.title}`}>
              <p>Delete “{m.title}”? The classes lose it straight away.</p>
              <span className="mat-btns">
                <button className="tb quiet" onClick={() => setMode("view")}>Keep it</button>
                <button className="tb danger" disabled={busy === "delete"} onClick={() => run("delete", async () => { await materialApi.remove(m.id); onRemoved(m.id); })}>{busy === "delete" ? "Deleting…" : "Delete"}</button>
              </span>
            </div>
          ) : (
            <div className="mat-btns">
              {!waiting && <button className="tb sm" disabled={!!busy} onClick={() => setMode("edit")}>Edit</button>}
              <button className="tb sm danger" disabled={!!busy} onClick={() => setMode("delete")}>Delete</button>
            </div>
          )}
          {err && <p className="err" role="alert">{err}</p>}
        </>
      )}
    </li>
  );
}
