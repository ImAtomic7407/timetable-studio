import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ANSWER_LABEL, ANSWER_REASONS, type Answer } from "./answerReasons";
import { useStore } from "../../store/store";
import { isBackendDomain } from "../../data/domains/registry";
import { ago } from "./leaveApi";
import { messagesApi, type OfficeThread, type ThreadSummary } from "./messagesApi";
import type { Message } from "../teacherApp/teacherApi";
import { useLive } from "../../data/api/live";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const dayLabel = (iso: string) => {
  const d = new Date(iso), t = new Date(), y = new Date(t); y.setDate(t.getDate() - 1);
  if (d.toDateString() === t.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
};

/** The office's side of the teachers' conversations: one per teacher, shared by everyone in the office. */
export function MessagesPage() {
  if (!isBackendDomain("auth")) return (
    <div className="page scroll">
      <h1>Messages</h1>
      <p className="lede">Sign in on the college server to see this.</p>
    </div>
  );
  return <Messages />;
}

function Messages() {
  const { toast } = useStore();
  const [threads, setThreads] = useState<ThreadSummary[] | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [open, setOpen] = useState<OfficeThread | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    try { setThreads(await messagesApi.threads()); setError(null); }
    catch (e) { setError(errText(e)); }
  }, []);
  useEffect(() => { void loadList(); }, [loadList]);
  const [pulse, setPulse] = useState(0);
  // On a narrow screen the list and the conversation take turns; this says which is up.
  const [reading, setReading] = useState(false);
  useLive(["messages", "cover"], () => { void loadList(); setPulse((n) => n + 1); });

  // Whoever is waiting for an answer opens first.
  useEffect(() => {
    if (openId || !threads?.length) return;
    setOpenId((threads.find((t) => t.waiting) ?? threads[0]).userId);
  }, [threads, openId]);

  useEffect(() => {
    if (!openId) return;
    let on = true;
    const load = () => messagesApi.thread(openId).then((t) => { if (on) { setOpen(t); void loadList(); } })
      .catch((e) => on && setError(errText(e)));
    void load();
    return () => { on = false; };
  }, [openId, loadList, pulse]);

  const waiting = threads?.filter((t) => t.waiting).length ?? 0;

  return (
    <div className="page msg-page">
      <div className="page-head">
        <div>
          <h1>Messages</h1>
        </div>
      </div>
      {error && <div className="note bad">Could not load messages: {error}</div>}
      <div className={`msg-grid${reading ? " reading" : ""}`}>
        <aside className="msg-list" aria-label="Conversations">
          <div className="msg-list-head">
            <span>Teachers</span>
            {waiting > 0 && <span className="msg-waiting-count">{waiting} waiting</span>}
          </div>
          {threads === null ? <p className="muted msg-pad">Loading…</p>
            : threads.length === 0 ? <p className="msg-empty msg-pad">No messages yet. When a teacher writes, or asks to be let off a cover, it appears here and in the bell.</p>
            : <ul>
                {threads.map((t) => (
                  <li key={t.userId}>
                    <button className={`msg-row${t.userId === openId ? " on" : ""}${t.unread ? " unread" : ""}`} aria-current={t.userId === openId || undefined}
                      onClick={() => { setOpenId(t.userId); setReading(true); }}>
                      <span className="msg-avatar" aria-hidden="true">{t.name.replace(/^(mr|ms|mrs|dr|prof)\.?\s+/i, "")[0]}</span>
                      <span className="msg-row-main">
                        <span className="msg-row-top"><b>{t.name}</b><time>{ago(t.last.createdAt)}</time></span>
                        <span className="msg-row-last" data-ui-skip>{t.last.from === "office" ? "You: " : ""}{t.last.body}</span>
                        {t.waiting && <span className="msg-flag">Asks to be let off a cover</span>}
                      </span>
                      {t.unread > 0 && <span className="msg-unread">{t.unread}</span>}
                    </button>
                  </li>
                ))}
              </ul>}
        </aside>
        <section className="msg-thread">
          {open ? <Conversation thread={open} onChange={(t) => { setOpen(t); void loadList(); }} toast={toast} onBack={() => setReading(false)} />
            : <div className="msg-empty msg-pad">Pick a teacher to read the conversation.</div>}
        </section>
      </div>
    </div>
  );
}

function Conversation({ thread, onChange, toast, onBack }: {
  thread: OfficeThread; onChange: (t: OfficeThread) => void; toast: (text: string, tone?: "ok" | "bad" | "info") => void;
  onBack: () => void;
}) {
  const body = useRef<HTMLDivElement>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  useLayoutEffect(() => { const b = body.current; if (b) b.scrollTop = b.scrollHeight; }, [thread.userId, thread.messages.length]);

  const send = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const v = text.trim(); if (!v || busy) return;
    setBusy("send");
    try { onChange(await messagesApi.send(thread.userId, v)); setText(""); }
    catch (x) { toast(errText(x), "bad"); }
    finally { setBusy(null); }
  };
  const answer = async (coverId: string, a: Answer, note: string) => {
    setBusy(coverId);
    try {
      const t = await messagesApi.answer(coverId, a, note.trim() || undefined);
      if (t) onChange(t);
      toast(a === "let_off" ? `${thread.name} is let off. The class needs cover again on Substitutions.` : `${thread.name} keeps the cover.`, "ok");
    } catch (x) { toast(errText(x), "bad"); }
    finally { setBusy(null); }
  };

  let lastDay = "";
  return (
    <>
      <header className="msg-thread-head">
        <button type="button" className="btn sm ghost msg-back" onClick={onBack} aria-label="Back to all conversations">‹ All</button>
        <span className="msg-avatar lg" aria-hidden="true">{thread.name.replace(/^(mr|ms|mrs|dr|prof)\.?\s+/i, "")[0]}</span>
        <div><b>{thread.name}</b><span>Teacher · everyone in the office sees this conversation</span></div>
      </header>
      <div className="msg-body" ref={body}>
        {thread.messages.map((m) => {
          const k = new Date(m.createdAt).toDateString();
          const sep = k !== lastDay ? <div className="msg-day">{dayLabel(m.createdAt)}</div> : null;
          lastDay = k;
          return (
            <div key={m.id} className="msg-item">
              {sep}
              {m.kind === "cover.declined"
                ? <DeclineCard m={m} name={thread.name} open={!!m.coverId && thread.waiting.includes(m.coverId)} busy={busy === m.coverId} onAnswer={answer} />
                : m.kind === "notice" ? <Notice m={m} name={thread.name} /> : <Bubble m={m} />}
            </div>
          );
        })}
      </div>
      <form className="msg-compose" onSubmit={send}>
        <textarea className="input" rows={1} value={text} placeholder={`Write to ${thread.name}`} aria-label={`Message to ${thread.name}`}
          onChange={(e) => { setText(e.target.value); e.target.style.height = "auto"; e.target.style.height = Math.min(e.target.scrollHeight, 140) + "px"; }}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(); } }} />
        <button className="btn primary" disabled={!text.trim() || busy === "send"}>{busy === "send" ? "Sending…" : "Send"}</button>
      </form>
    </>
  );
}

/** A line the system wrote when a cover or leave changed — not a chat message. */
function Notice({ m, name }: { m: Message; name: string }) {
  return (
    <div className="msg-note">
      <span>{m.body}</span>
      <span className="msg-at">{m.from === "teacher" ? name : m.authorName ?? "The office"} · {clock(m.createdAt)}</span>
    </div>
  );
}

function Bubble({ m }: { m: Message }) {
  const office = m.from === "office";
  return (
    <div className={`msg-bub${office ? " office" : ""}`} data-ui-skip>
      {office && m.authorName && <span className="msg-by">{m.authorName}</span>}
      {m.body}
      <span className="msg-at">{clock(m.createdAt)}{office ? (m.read ? " · Seen" : " · Sent") : ""}</span>
    </div>
  );
}

export function DeclineCard({ m, name, open, busy, onAnswer }: {
  m: Message; name: string; open: boolean; busy: boolean; onAnswer: (coverId: string, a: Answer, note: string) => void;
}) {
  const [pick, setPick] = useState<Answer | null>(null);
  const [writing, setWriting] = useState(false);
  const [note, setNote] = useState("");
  const send = (why: string) => { if (m.coverId && !busy) onAnswer(m.coverId, pick!, why); };
  return (
    <div className={`msg-decline${open ? " open" : ""}`}>
      <span className="msg-decline-k">Asks to be let off a cover · {clock(m.createdAt)}</span>
      <blockquote data-ui-skip>{m.body}</blockquote>
      {open && m.coverId ? (
        <div className="msg-decline-act">
          {!pick ? (
            <>
              <div className="msg-decline-btns">
                <button className="btn primary sm" data-answer="let_off" disabled={busy} onClick={() => setPick("let_off")}>{ANSWER_LABEL.let_off}</button>
                <button className="btn sm" data-answer="keep" disabled={busy} onClick={() => setPick("keep")}>{ANSWER_LABEL.keep}</button>
              </div>
              <p className="msg-decline-hint">Letting them off frees the class for someone else on Substitutions.</p>
            </>
          ) : (
            <>
              <p className="msg-decline-ask"><b>{ANSWER_LABEL[pick]}</b> · tap a reason to send it to {name}</p>
              {writing ? (
                <form className="msg-decline-btns" onSubmit={(e) => { e.preventDefault(); if (note.trim()) send(note.trim()); }}>
                  <input className="input" value={note} maxLength={300} autoFocus onChange={(e) => setNote(e.target.value)}
                    placeholder={`Your reason for ${name}`} aria-label={`Your reason for ${name}`} />
                  <button className="btn primary sm" disabled={busy || !note.trim()}>{busy ? "Sending…" : "Send"}</button>
                </form>
              ) : (
                <div className="msg-decline-btns">
                  {ANSWER_REASONS[pick].map((r) => (
                    <button key={r} className="btn sm msg-reason" data-reason disabled={busy} onClick={() => send(r)}>{r}</button>
                  ))}
                  <button className="btn sm ghost" disabled={busy} onClick={() => setWriting(true)}>Write my own</button>
                </div>
              )}
              <button className="btn sm ghost msg-decline-back" disabled={busy} onClick={() => { setPick(null); setWriting(false); setNote(""); }}>Back</button>
            </>
          )}
        </div>
      ) : <span className="msg-decline-done">Answered</span>}
    </div>
  );
}
