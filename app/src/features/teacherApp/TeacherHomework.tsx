import { dayOf } from "../../domain/dayOf";
import { useCallback, useEffect, useState } from "react";
import { postKey } from "@core";
import { useStore } from "../../store/store";
import { useLive } from "../../data/api/live";
import { useTeacher } from "./TeacherApp";
import { homeworkApi, serverSession } from "./teacherApi";
import { dropOutbox, needsDate, outboxDraft, postOrKeep, refusedPostLine, waitingPosts, type OutboxItem, type PostDraft } from "../../native/outbox";
import { FilePicker } from "../files/FilePicker";
import { PostFiles } from "../files/PostFiles";
import { openFile } from "../files/openFile";
import { draftFiles, draftRows } from "../files/draftRows";
import { attemptSignature, readyToSend, savedRows, type Picked } from "../files/picked";
import { uploadNew } from "../files/uploadApi";
import { useAttempt } from "../files/useAttempt";
import { useDriveEnabled } from "../files/useDriveEnabled";
import { ClassPicker } from "./TeacherMaterial";
import {
  AHEAD_DAYS, MAX_BODY, MAX_DETAILS, MAX_TITLE, NOTICE_DAYS, addDays, boardApi, dayWords, dueChoices, dueProblem, homeworkChange, homeworkPost, homeworkProblem,
  noticeChange, noticeClassIds, noticeProblem, noticeShowText, pairLabel, pairs, pickerClasses, restoreHomework, shortDay, splitHomework,
  type BoardClass, type MyHomework, type MyNotice,
} from "./homework";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
type Say = (t: { title: string; body?: string }) => void;

/** Homework and class notices: the teacher posts for the classes they teach; students see them on their portal. */
export function TeacherHomework() {
  const { impersonating } = useStore();
  const { say } = useTeacher();
  const on = serverSession() && !impersonating;
  const [classes, setClasses] = useState<BoardClass[] | null>(null);
  const [mine, setMine] = useState<{ today: string; homework: MyHomework[]; notices: MyNotice[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [waiting, setWaiting] = useState<OutboxItem[]>([]);
  const [back, setBack] = useState<Restore | null>(null);

  const load = useCallback(async () => {
    if (!on) return;
    try {
      const [c, m] = await Promise.all([boardApi.classes(), boardApi.mine()]);
      setClasses(c.classes); setMine(m); setError(null);
    } catch (e) { setError(errText(e)); }
    // Posts the phone is keeping show whether or not the college answered.
    try { setWaiting(await waitingPosts("homework")); } catch { setWaiting([]); }
  }, [on]);
  useEffect(() => { void load(); }, [load]);
  useLive(["class-board"], () => { void load(); });

  const putHw = (h: MyHomework) => setMine((m) => m && { ...m, homework: [h, ...m.homework.filter((x) => x.id !== h.id)] });
  const dropHw = (id: string) => setMine((m) => m && { ...m, homework: m.homework.filter((x) => x.id !== id) });
  const putNotice = (n: MyNotice) => setMine((m) => m && { ...m, notices: [n, ...m.notices.filter((x) => x.id !== n.id)] });
  const dropNotice = (id: string) => setMine((m) => m && { ...m, notices: m.notices.filter((x) => x.id !== id) });
  const changeDate = async (i: OutboxItem) => {
    const draft = await outboxDraft(i.key);
    if (draft) setBack({ id: i.key, draft });
  };
  const dropWaiting = async (i: OutboxItem) => { await dropOutbox(i.key); await load(); };

  return (
    <div className="tpage"><div className="tpage-in">
      <h1 className="pt">Homework</h1>
      {!on
        ? <div className="t-empty"><b>{impersonating ? "Homework stays with its teacher" : "Not connected to the college server"}</b>
            {impersonating ? `Only ${impersonating.name} can set and change their homework.` : "Sign in on the college server to set homework."}</div>
        : error && !classes
          ? <p className="err" role="alert">{error}</p>
          : !classes || !mine
            ? <p className="signed">Loading…</p>
            : classes.length === 0
              ? <div className="t-empty"><b>No classes yet</b></div>
              : <HomeworkBoard classes={classes} today={mine.today} homework={mine.homework} notices={mine.notices} say={say}
                  putHw={putHw} dropHw={dropHw} putNotice={putNotice} dropNotice={dropNotice}
                  waiting={waiting} back={back} onChangeDate={(i) => void changeDate(i)} onDropWaiting={(i) => void dropWaiting(i)}
                  onPosted={() => void load()} onRestored={() => setBack(null)} />}
    </div></div>
  );
}

export function HomeworkBoard({
  classes, today, homework, notices, say, putHw, dropHw, putNotice, dropNotice,
  waiting = [], back = null, onChangeDate = () => {}, onDropWaiting = () => {}, onPosted = () => {}, onRestored,
}: {
  classes: BoardClass[]; today: string; homework: MyHomework[]; notices: MyNotice[]; say: Say;
  putHw: (h: MyHomework) => void; dropHw: (id: string) => void; putNotice: (n: MyNotice) => void; dropNotice: (id: string) => void;
  /** Posts the phone is keeping until they go, and the one being put back in the form. */
  waiting?: OutboxItem[]; back?: Restore | null; onChangeDate?: (i: OutboxItem) => void; onDropWaiting?: (i: OutboxItem) => void;
  /** After a post was sent or kept: the list is read again. */
  onPosted?: () => void; onRestored?: () => void;
}) {
  const { coming, past } = splitHomework(homework);
  return (
    <>
      <PostForm classes={classes} today={today} back={back} onRestored={onRestored}
        onHomework={(how, about) => {
          onPosted();
          say(how === "sent"
            ? { title: "Homework set", body: `${about.label} sees it, due ${dayWords(about.due, today).toLowerCase()}.` }
            : { title: "Ready to send", body: `${about.title} goes to ${about.label} by itself as soon as it can.` });
        }}
        onNotice={(n) => { putNotice(n); say({ title: "Notice posted", body: `On the board for ${n.to.map((t) => t.name).join(", ")}.` }); }} />
      <section className="mat-list hw-sec" aria-labelledby="hw-coming">
        <h2 id="hw-coming">Coming up{coming.length ? <span className="mat-n">{coming.length}</span> : null}</h2>
        <WaitingHomework items={waiting} today={today} onChangeDate={onChangeDate} onDelete={onDropWaiting} />
        {coming.length === 0
          ? (waiting.length === 0 ? <div className="t-empty"><b>No homework due</b></div> : null)
          : <ul className="tpanel mat-rows">
              {coming.map((h) => <HomeworkRow key={h.id} h={h} today={today} say={say} onChanged={putHw}
                onRemoved={() => { dropHw(h.id); say({ title: "Deleted", body: `${h.title} is gone for ${h.className}.` }); }} />)}
            </ul>}
      </section>
      {past.length > 0 && (
        <section className="mat-list hw-sec" aria-labelledby="hw-past">
          <h2 id="hw-past">Already due</h2>
          <ul className="hw-past">
            {past.map((h) => <PastRow key={h.id} h={h} onRemoved={() => dropHw(h.id)} />)}
          </ul>
        </section>
      )}
      <section className="mat-list hw-sec" aria-labelledby="hw-notices">
        <h2 id="hw-notices">Your notices{notices.length ? <span className="mat-n">{notices.length}</span> : null}</h2>
        {notices.length === 0
          ? <div className="t-empty"><b>No notices yet</b>Choose “Class notice” above to tell your classes about a test, a room change or anything else.</div>
          : <ul className="tpanel mat-rows">
              {notices.map((n) => <NoticeRow key={n.id} n={n} classes={classes} today={today} onChanged={putNotice}
                onRemoved={() => { dropNotice(n.id); say({ title: "Deleted", body: `${n.title} is off the board.` }); }} />)}
            </ul>}
      </section>
    </>
  );
}

/** Homework the phone is keeping until it goes: waiting, or refused because its due day passed (then Change date). */
export function WaitingHomework({ items, today, onChangeDate, onDelete }: {
  items: OutboxItem[]; today: string; onChangeDate: (i: OutboxItem) => void; onDelete: (i: OutboxItem) => void;
}) {
  if (items.length === 0) return null;
  return (
    <ul className="tpanel mat-rows hw-waiting">
      {items.map((i) => <WaitingRow key={i.key} i={i} today={today} onChangeDate={onChangeDate} onDelete={onDelete} />)}
    </ul>
  );
}

function WaitingRow({ i, today, onChangeDate, onDelete }: {
  i: OutboxItem; today: string; onChangeDate: (i: OutboxItem) => void; onDelete: (i: OutboxItem) => void;
}) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const dateIssue = needsDate(i);
  const count = i.post?.files.length ?? 0;
  const due = String(i.post?.body.dueDate ?? "");
  return (
    <li className="mat-item">
      <div className="mat-main">
        <p className="hw-when">
          {due && <span className="hw-tag">{dayWords(due, today)}</span>} <span className={dateIssue ? "hw-late" : undefined}>{dateIssue ? refusedPostLine(i) : "Waiting to send"}</span>
        </p>
        <h3>{i.title}</h3>
        <p className="mat-meta">{[i.post?.label, `${count} ${count === 1 ? "file" : "files"}`].filter(Boolean).join(" · ")}</p>
      </div>
      {asking
        ? <div className="mat-confirm" role="group" aria-label={`Delete ${i.title}`}>
            <p>Delete “{i.title}”? It has not gone to students yet.</p>
            <span className="mat-btns">
              <button type="button" className="tb quiet" onClick={() => setAsking(false)}>Keep it</button>
              <button type="button" className="tb danger" disabled={busy} onClick={() => { setBusy(true); onDelete(i); }}>{busy ? "Deleting…" : "Delete"}</button>
            </span>
          </div>
        : <div className="mat-btns">
            {dateIssue && <button type="button" className="tb sm" onClick={() => onChangeDate(i)}>Change date</button>}
            <button type="button" className="tb sm danger" onClick={() => setAsking(true)}>Delete</button>
          </div>}
    </li>
  );
}

/** Due-day choices: the next classes of that subject, or any other day. */
function DuePicker({ value, onChange, choices, today, legend }: {
  value: string; onChange: (d: string) => void; choices: ReturnType<typeof dueChoices>; today: string; legend: string;
}) {
  const other = !!value && !choices.some((c) => c.date === value);
  return (
    <fieldset className="hw-due">
      <legend>{legend}</legend>
      <div className="hw-chips">
        {choices.map((c) => (
          <button key={c.date} type="button" className="hw-chip" aria-pressed={value === c.date} onClick={() => onChange(c.date)}>
            <b>{c.label}</b><small>{c.hint}</small>
          </button>
        ))}
        <label className={`hw-chip hw-other${other ? " on" : ""}`}>
          <small>{choices.length ? "Another day" : "Due day"}</small>
          <input type="date" value={other ? value : ""} min={today} max={addDays(today, AHEAD_DAYS)} onChange={(e) => onChange(e.target.value)} />
        </label>
      </div>
    </fieldset>
  );
}

/** A kept homework put back in the form so its day can be chosen again (its kept copy goes once the new post has gone or been kept). */
export type Restore = { id: string; draft: PostDraft };
export type PostedHow = "sent" | "kept";

export function PostForm({ classes, today, onHomework, onNotice, back = null, onRestored }: {
  classes: BoardClass[]; today: string; onHomework: (how: PostedHow, about: { label: string; title: string; due: string }) => void; onNotice: (n: MyNotice) => void;
  back?: Restore | null; onRestored?: () => void;
}) {
  const all = pairs(classes);
  const [kind, setKind] = useState<"homework" | "notice">("homework");
  const [pairKey, setPairKey] = useState(() => (all.length === 1 ? all[0].key : ""));
  const pair = all.find((p) => p.key === pairKey);
  const [due, setDue] = useState(() => (all.length === 1 ? all[0].subject.next[0] ?? "" : ""));
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [body, setBody] = useState("");
  const [until, setUntil] = useState("");
  const [ids, setIds] = useState<string[]>(() => (classes.length === 1 ? [classes[0].id] : []));
  const [files, setFiles] = useState<Picked[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const drive = useDriveEnabled();
  const attempt = useAttempt();

  // Change date: the kept post comes back into the form with its files, and the old day is left for the teacher to choose again.
  const backId = back?.id;
  useEffect(() => {
    if (!back) return;
    const r = restoreHomework(back.draft, pairs(classes), today);
    setKind("homework"); setPairKey(r.pairKey); setTitle(r.title); setDetails(r.details); setDue(r.due); setFiles(draftRows(back.draft.files)); setErr(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backId]);

  const choose = (key: string) => {
    setPairKey(key);
    setDue(all.find((p) => p.key === key)?.subject.next[0] ?? "");
  };
  const problem = kind === "homework"
    ? homeworkProblem({ pair, title, details, dueDate: due }, today) ?? readyToSend(files, false)
    : noticeProblem({ title, body, until, classIds: ids }, today);
  const touched = !!(title || details || body || files.length);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (problem || busy) return;
    setBusy(true); setErr(null);
    try {
      if (kind === "homework" && pair) {
        // Files go up first under keys made from this try, so sending again after a lost reply stores nothing twice.
        // When the college cannot be reached the phone keeps the whole post and sends it by itself.
        const key = attempt(attemptSignature({ pair: pairKey, title, details, due }, files));
        const d = { classId: pair.classId, subjectId: pair.subject.id, title, details, dueDate: due };
        const how = await postOrKeep(homeworkPost(d, draftFiles(files), pairLabel(pair)), undefined, key);
        if (back) { await dropOutbox(back.id); onRestored?.(); }
        onHomework(how, { label: pairLabel(pair), title: title.trim(), due });
        setTitle(""); setDetails(""); setFiles([]); setDue(pair.subject.next[0] ?? "");
      } else {
        onNotice(await boardApi.postNotice({ title: title.trim(), body: body.trim(), until: until || null, classIds: ids }));
        setTitle(""); setBody(""); setUntil("");
      }
    } catch (x) { setErr(errText(x)); }
    finally { setBusy(false); }
  };

  return (
    <form className="tpanel mat-share hw-form" onSubmit={submit} aria-label={kind === "homework" ? "Set homework" : "Post a class notice"}>
      <div className="seg" role="group" aria-label="What to post">
        <button type="button" aria-pressed={kind === "homework"} onClick={() => { setKind("homework"); setErr(null); }}>Homework</button>
        <button type="button" aria-pressed={kind === "notice"} onClick={() => { setKind("notice"); setErr(null); }}>Class notice</button>
      </div>
      {kind === "homework" ? <>
        <div className="mat-fields one">
          <label>Class and subject
            <select value={pairKey} onChange={(e) => choose(e.target.value)}>
              {all.length > 1 && <option value="">Choose…</option>}
              {all.map((p) => <option key={p.key} value={p.key}>{pairLabel(p)}</option>)}
            </select></label>
          <label>What to do
            <input type="text" value={title} maxLength={MAX_TITLE} placeholder="Exercise 4.2, questions 1–10" onChange={(e) => setTitle(e.target.value)} /></label>
          <label>Details <span>· shown with every file</span>
            <textarea rows={3} value={details} maxLength={MAX_DETAILS} onChange={(e) => setDetails(e.target.value)} /></label>
        </div>
        <FilePicker value={files} onChange={setFiles} needOne={false} driveEnabled={drive} />
        {pair && <DuePicker legend="Due" value={due} onChange={setDue} choices={dueChoices(pair.subject, today)} today={today} />}
      </> : <>
        <div className="mat-fields one">
          <label>Heading
            <input type="text" value={title} maxLength={MAX_TITLE} placeholder="Class test on Monday" onChange={(e) => setTitle(e.target.value)} /></label>
          <label>Notice <span>optional</span>
            <textarea rows={4} value={body} maxLength={MAX_BODY} onChange={(e) => setBody(e.target.value)} /></label>
        </div>
        <ClassPicker classes={pickerClasses(classes)} value={ids} onChange={setIds} legend="Which classes see it" />
        <div className="mat-fields">
          <label>Show until <span>optional · else {NOTICE_DAYS} days</span>
            <input type="date" value={until} min={today} max={addDays(today, 366)} onChange={(e) => setUntil(e.target.value)} /></label>
        </div>
      </>}
      <div className="mat-go">
        {err ? <p className="err" role="alert">{err}</p> : touched && problem ? <p className="signed">{problem}</p> : <span />}
        <button className="tb primary" type="submit" disabled={!!problem || busy}>
          {busy ? "Posting…" : kind === "homework" ? "Set homework" : "Post notice"}
        </button>
      </div>
    </form>
  );
}

function useRun() {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const run = async (what: string, fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(what); setErr(null);
    try { await fn(); } catch (x) { setErr(errText(x)); } finally { setBusy(null); }
  };
  return { busy, err, setErr, run };
}

function Confirm({ what, onKeep, onDelete, busy }: { what: string; onKeep: () => void; onDelete: () => void; busy: boolean }) {
  return (
    <div className="mat-confirm" role="group" aria-label={`Delete ${what}`}>
      <p>Delete “{what}”? Students lose it straight away.</p>
      <span className="mat-btns">
        <button type="button" className="tb quiet" onClick={onKeep}>Keep it</button>
        <button type="button" className="tb danger" disabled={busy} onClick={onDelete}>{busy ? "Deleting…" : "Delete"}</button>
      </span>
    </div>
  );
}

/** Changing homework: its texts, due day and files (add, take one away, change a caption). */
function HomeworkEdit({ h, today, onChanged, onCancel, say }: {
  h: MyHomework; today: string; onChanged: (h: MyHomework) => void; onCancel: () => void; say: Say;
}) {
  const [draft, setDraft] = useState({ title: h.title, details: h.details, dueDate: h.dueDate });
  const [files, setFiles] = useState<Picked[]>(() => savedRows(h.files));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const drive = useDriveEnabled();
  const attempt = useAttempt();
  // A due day left as it was is fine even if it is today; only a changed one is checked.
  const editProblem = !draft.title.trim() ? "Say what the homework is."
    : (draft.dueDate !== h.dueDate ? dueProblem(draft.dueDate, today) : null) ?? readyToSend(files, false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (editProblem || busy) return;
    setBusy(true); setErr(null);
    try {
      const key = attempt(attemptSignature({ ...draft, id: h.id }, files));
      const refs = await uploadNew(files, key);
      const next = await homeworkApi.update(h.id, homeworkChange(draft, refs), postKey(key));
      onChanged(next);
      if (next.dueDate !== h.dueDate) say({ title: "Due day changed", body: `${next.title} is now due ${dayWords(next.dueDate, today).toLowerCase()}.` });
    } catch (x) { setErr(errText(x)); }
    finally { setBusy(false); }
  };
  return (
    <form className="mat-edit" onSubmit={save} aria-label={`Change ${h.title}`}>
      <div className="mat-fields one">
        <label>What to do <input type="text" value={draft.title} maxLength={MAX_TITLE} onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></label>
        <label>Details <span>· shown with every file</span><textarea rows={3} value={draft.details} maxLength={MAX_DETAILS} onChange={(e) => setDraft({ ...draft, details: e.target.value })} /></label>
      </div>
      <FilePicker value={files} onChange={setFiles} needOne={false} driveEnabled={drive} />
      <div className="mat-fields">
        <label>Due <input type="date" value={draft.dueDate} min={today} max={addDays(today, AHEAD_DAYS)} onChange={(e) => setDraft({ ...draft, dueDate: e.target.value })} /></label>
      </div>
      <div className="mat-go">
        {err ? <p className="err" role="alert">{err}</p> : editProblem ? <p className="signed">{editProblem}</p> : <span />}
        <span className="mat-btns">
          <button type="button" className="tb quiet" onClick={onCancel}>Cancel</button>
          <button type="submit" className="tb primary" disabled={!!editProblem || busy}>{busy ? "Saving…" : "Save"}</button>
        </span>
      </div>
    </form>
  );
}

export function HomeworkRow({ h, today, onChanged, onRemoved, say }: {
  h: MyHomework; today: string; onChanged: (h: MyHomework) => void; onRemoved: () => void; say: Say;
}) {
  const [mode, setMode] = useState<"view" | "edit" | "delete">("view");
  const { busy, err, run } = useRun();
  const open = (f: { id: string; name: string }, inline: boolean) =>
    void run(`${inline ? "view" : "save"}:${f.id}`, () => openFile((i) => homeworkApi.file(h.id, f.id, i), f.name, inline));

  return (
    <li className="mat-item">
      {mode === "edit" ? (
        <HomeworkEdit h={h} today={today} say={say} onCancel={() => setMode("view")} onChanged={(next) => { onChanged(next); setMode("view"); }} />
      ) : (
        <>
          <div className="mat-main">
            <p className="hw-when"><span className="hw-tag">{dayWords(h.dueDate, today)}</span> by {h.dueAt}</p>
            <h3>{h.title}</h3>
            <p className="mat-meta">{h.className} · {h.subjectName}{h.files.length > 1 ? ` · ${h.files.length} files` : ""}</p>
            {h.details && <p className="mat-note hw-details" data-ui-skip>{h.details}</p>}
          </div>
          <PostFiles files={h.files} busy={busy} onOpen={open} />
          {mode === "delete"
            ? <Confirm what={h.title} busy={busy === "delete"} onKeep={() => setMode("view")}
                onDelete={() => void run("delete", async () => { await boardApi.removeHomework(h.id); onRemoved(); })} />
            : <div className="mat-btns">
                <button type="button" className="tb sm" disabled={!!busy} onClick={() => setMode("edit")}>Edit</button>
                <button type="button" className="tb sm danger" disabled={!!busy} onClick={() => setMode("delete")}>Delete</button>
              </div>}
          {err && <p className="err" role="alert">{err}</p>}
        </>
      )}
    </li>
  );
}

/** Work whose day has passed: one short line each, kept for 30 days. */
function PastRow({ h, onRemoved }: { h: MyHomework; onRemoved: () => void }) {
  const { busy, err, run } = useRun();
  return (
    <li>
      <time dateTime={h.dueDate}>{shortDay(h.dueDate)}</time>
      <span><b>{h.title}</b> · {h.className} · {h.subjectName}</span>
      <button type="button" className="tb sm quiet" disabled={!!busy} aria-label={`Delete ${h.title}`}
        onClick={() => void run("delete", async () => { await boardApi.removeHomework(h.id); onRemoved(); })}>{busy ? "Deleting…" : "Delete"}</button>
      {err && <p className="err" role="alert">{err}</p>}
    </li>
  );
}

export function NoticeRow({ n, classes, today, onChanged, onRemoved }: {
  n: MyNotice; classes: BoardClass[]; today: string; onChanged: (n: MyNotice) => void; onRemoved: () => void;
}) {
  const [mode, setMode] = useState<"view" | "edit" | "delete">("view");
  const { busy, err, setErr, run } = useRun();
  const start = () => ({ title: n.title, body: n.body, until: n.until ?? "", ids: noticeClassIds(n, classes), idsTouched: false });
  const [draft, setDraft] = useState(start);
  const reset = () => { setMode("view"); setErr(null); setDraft(start()); };
  // Classes the teacher no longer teaches stay on the notice unless the ticks are changed.
  const editProblem = noticeProblem({ title: draft.title, body: draft.body, until: draft.until, classIds: draft.idsTouched ? draft.ids : ["kept"] }, today, n.until);
  const save = (e: React.FormEvent) => { e.preventDefault(); void run("edit", async () => {
    onChanged(await boardApi.changeNotice(n.id, noticeChange(draft, n.until)));
    setMode("view");
  }); };

  return (
    <li className="mat-item">
      {mode === "edit" ? (
        <form className="mat-edit" onSubmit={save} aria-label={`Change ${n.title}`}>
          <div className="mat-fields one">
            <label>Heading <input type="text" value={draft.title} maxLength={MAX_TITLE} onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></label>
            <label>Notice <span>optional</span><textarea rows={4} value={draft.body} maxLength={MAX_BODY} onChange={(e) => setDraft({ ...draft, body: e.target.value })} /></label>
          </div>
          <ClassPicker classes={pickerClasses(classes)} value={draft.ids} legend="Which classes see it"
            onChange={(ids) => setDraft({ ...draft, ids, idsTouched: true })} />
          <div className="mat-fields">
            <label>Show until <span>optional · else {NOTICE_DAYS} days from posting</span>
              <input type="date" value={draft.until} min={draft.until === (n.until ?? "") ? undefined : today} max={addDays(today, 366)} onChange={(e) => setDraft({ ...draft, until: e.target.value })} /></label>
          </div>
          <div className="mat-go">
            {err ? <p className="err" role="alert">{err}</p> : editProblem ? <p className="signed">{editProblem}</p> : <span />}
            <span className="mat-btns">
              <button type="button" className="tb quiet" onClick={reset}>Cancel</button>
              <button type="submit" className="tb primary" disabled={!!editProblem || busy === "edit"}>{busy === "edit" ? "Saving…" : "Save"}</button>
            </span>
          </div>
        </form>
      ) : (
        <>
          <div className="mat-main">
            <h3>{n.title}</h3>
            <p className="mat-meta">Posted {shortDay(dayOf(n.createdAt))} · {noticeShowText(n, today)}</p>
            {n.body && <p className="mat-note hw-details">{n.body}</p>}
            <p className="mat-for"><span>For</span> {n.to.map((t) => t.name).join(", ")}</p>
          </div>
          {mode === "delete"
            ? <Confirm what={n.title} busy={busy === "delete"} onKeep={() => setMode("view")}
                onDelete={() => void run("delete", async () => { await boardApi.removeNotice(n.id); onRemoved(); })} />
            : <div className="mat-btns">
                <button type="button" className="tb sm" disabled={!!busy} onClick={() => { reset(); setMode("edit"); }}>Edit</button>
                <button type="button" className="tb sm danger" disabled={!!busy} onClick={() => setMode("delete")}>Delete</button>
              </div>}
          {err && <p className="err" role="alert">{err}</p>}
        </>
      )}
    </li>
  );
}
