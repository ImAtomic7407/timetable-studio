import { useCallback, useEffect, useRef, useState } from "react";
import { useStore } from "../../store/store";
import { useLive } from "../../data/api/live";
import { useBackClose } from "../../native";
import { useTeacher } from "./TeacherApp";
import { initialOf } from "./day";
import {
  MAX_REPLY, PRIVATE_NOTE, doubtsApi, lineOf, newCount, replyText, stateOf, threadActions, unreadTotal, whenText,
  type DoubtRow, type DoubtThreadFull, type DoubtsList,
} from "./doubts";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function Face({ id, name, has }: { id: string; name: string; has: boolean }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!has) return;
    let made: string | null = null;
    let on = true;
    doubtsApi.photo(id).then((b) => { if (on) { made = URL.createObjectURL(b); setSrc(made); } }, () => { /* initials stay */ });
    return () => { on = false; if (made) URL.revokeObjectURL(made); };
  }, [id, has]);
  return src
    ? <img className="td-face" src={src} alt="" decoding="async" />
    : <span className="td-face" aria-hidden="true">{initialOf(name)}</span>;
}

/** Students' doubts, apart from the chat with the office. */
export function TeacherDoubts() {
  const { impersonating } = useStore();
  const [list, setList] = useState<DoubtsList | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useBackClose(!!open, () => setOpen(null));
  const load = useCallback(async () => {
    try { setList(await doubtsApi.list()); setError(null); } catch (e) { setError(errText(e)); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useLive(["doubts"], () => { void load(); });

  return (
    <div className="tpage"><div className="tpage-in">
      <h1 className="pt">Doubts</h1>
      {error && !list ? <p className="err" role="alert">{error}</p>
        : !list ? <p className="signed">Loading…</p>
        : list.viewing || impersonating ? <Counts list={list} />
        : open ? <Thread id={open} onBack={() => { setOpen(null); void load(); }} />
        : <Inbox list={list} onOpen={setOpen} />}
    </div></div>
  );
}

export function Counts({ list }: { list: DoubtsList }) {
  const c = list.counts ?? { threads: 0, unread: 0, new: 0 };
  return (
    <div className="t-empty">
      <b>{c.threads} {c.threads === 1 ? "conversation" : "conversations"}, {c.unread} unread, {c.new} waiting for an answer</b>
      {PRIVATE_NOTE}
    </div>
  );
}

function Row({ t, onOpen, whole }: { t: DoubtRow & { text?: string }; onOpen: (id: string) => void; whole?: boolean }) {
  const state = stateOf(t);
  return (
    <li>
      <button type="button" className="td-row" onClick={() => onOpen(t.id)}>
        <Face id={t.id} name={t.studentName} has={t.hasPhoto} />
        <span className="td-main">
          <span className="td-name">
            {t.unread && <span className="td-dot"><span className="sr-only">Unread</span></span>}
            <span>{t.studentName}</span> <span className="num td-roll">{t.rollNo}</span></span>
          <span className={whole ? "td-whole" : "td-line"}>{whole && t.text ? t.text : lineOf(t)}</span>
          {state && <span className="td-state">{state}</span>}
        </span>
        <time className="td-time num" dateTime={t.lastAt}>{whenText(t.lastAt)}</time>
      </button>
    </li>
  );
}

export function Inbox({ list, onOpen }: { list: DoubtsList; onOpen: (id: string) => void }) {
  if (!list.new.length && !list.classes.length) {
    return <div className="t-empty"><b>No doubts yet</b></div>;
  }
  return (
    <div className="td-inbox">
      <p className="signed">{unreadTotal(list)} unread · {newCount(list)} waiting for an answer</p>
      <section aria-labelledby="td-new">
        <h2 id="td-new" className="td-h">Waiting for your answer <span className="num">{list.new.length}</span></h2>
        {list.new.length
          ? <ul className="td-list">{list.new.map((t) => <Row key={t.id} t={t} whole onOpen={onOpen} />)}</ul>
          : <p className="signed">Nothing is waiting for an answer.</p>}
      </section>
      {list.classes.map((c) => (
        <section key={c.sectionId} aria-label={c.className}>
          <h2 className="td-h">{c.className} {c.unread > 0 && <span className="td-unread num">{c.unread} unread</span>}</h2>
          <ul className="td-list">{c.threads.map((t) => <Row key={t.id} t={t} onOpen={onOpen} />)}</ul>
        </section>
      ))}
    </div>
  );
}

export function Thread({ id, onBack }: { id: string; onBack: () => void }) {
  const { say } = useTeacher();
  const [t, setT] = useState<DoubtThreadFull | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const load = useCallback(async () => {
    try { setT(await doubtsApi.thread(id)); setError(null); } catch (e) { setError(errText(e)); }
  }, [id]);
  useEffect(() => { void load(); }, [load]);
  useLive(["doubts"], () => { void load(); });
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [t?.messages.length]);

  const run = async (f: () => Promise<unknown>, done?: string) => {
    setBusy(true); setError(null);
    try { await f(); await load(); if (done) say({ title: done }); } catch (e) { setError(errText(e)); }
    setBusy(false);
  };
  if (!t) return <div><button type="button" className="tb quiet" onClick={onBack}>Back to doubts</button>{error ? <p className="err" role="alert">{error}</p> : <p className="signed">Loading…</p>}</div>;
  const a = threadActions(t);
  const text = replyText(draft);
  return (
    <div className="td-thread">
      <div className="td-head">
        <button type="button" className="tb quiet" onClick={onBack}>Back to doubts</button>
        <Face id={id} name={t.student.name} has={t.student.hasPhoto} />
        <div><b>{t.student.name}</b><span className="td-sub">{t.student.rollNo} · {t.student.className}</span></div>
        <div className="td-acts">
          {a.canMarkAnswered && <button type="button" className="tb sm" disabled={busy} onClick={() => void run(() => doubtsApi.answered(id), "Marked answered")}>Mark answered</button>}
          <button type="button" className="tb sm" disabled={busy} onClick={() => void run(() => doubtsApi.pause(id, a.pauseDays), a.pauseDays ? "Messages paused for 7 days" : "They can write again")}>{a.pauseLabel}</button>
        </div>
      </div>
      {t.paused && <p className="signed" role="status">Messages are paused{t.pausedUntil ? ` until ${whenText(t.pausedUntil)}` : ""}. The student can read but not write.</p>}
      <ol className="td-msgs" aria-label="Messages">
        {t.messages.map((m) => (
          <li key={m.id} className={m.fromStudent ? "theirs" : "mine"}>
            <p data-ui-skip>{m.text}</p><time className="num" dateTime={m.at}>{whenText(m.at)}</time>
          </li>
        ))}
      </ol>
      <div ref={end} />
      {error && <p className="err" role="alert">{error}</p>}
      <form className="td-compose" onSubmit={(e) => { e.preventDefault(); if (text) void run(async () => { await doubtsApi.reply(id, text); setDraft(""); }); }}>
        <label className="sr-only" htmlFor="td-reply">Your reply</label>
        <textarea id="td-reply" rows={2} maxLength={MAX_REPLY} value={draft} placeholder="Write your answer" onChange={(e) => setDraft(e.target.value)} />
        <button type="submit" className="tb primary" disabled={!text || busy}>{busy ? "Sending…" : "Send"}</button>
      </form>
    </div>
  );
}
