import { useCallback, useEffect, useRef, useState } from "react";
import { useLive } from "../../data/api/live";
import { useBackClose } from "../../native";
import { Icon, S_ICONS } from "./parts";
import { MAX_DOUBT, PRIVATE_LINE, composerState, doubtRows, doubtText, lastWords, sentAt, subjectsLine, threadLabel } from "./doubts";
import type { DoubtConversation, DoubtList, StudentApi } from "./studentApi";

type View = { kind: "list" } | { kind: "thread"; id: string } | { kind: "new"; ref: string };

/** The list while staff view as the student: counts only, and a plain line that doubts are private. */
export function DoubtsPrivate({ list }: { list: DoubtList | null }) {
  const c = list?.counts;
  return (
    <div className="s-page">
      <header className="s-hello"><h1>Doubts</h1><p>Questions to teachers</p></header>
      <section className="s-card">
        <p>{PRIVATE_LINE}</p>
        {c && <p className="s-meta">{c.threads} {c.threads === 1 ? "conversation" : "conversations"}{c.unread ? ` · ${c.unread} not read yet` : ""}</p>}
      </section>
    </div>
  );
}

function Thread({ api, id, teacherRef, name, subjects, onBack, onMade }: {
  api: StudentApi; id: string | null; teacherRef: string; name: string; subjects: string[]; onBack: () => void; onMade: (id: string) => void;
}) {
  const [conv, setConv] = useState<DoubtConversation | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const load = useCallback(async () => {
    if (!id) return;
    try { setConv(await api.doubt(id)); setErr(null); } catch (e) { setErr(e instanceof Error ? e.message : "Could not open this"); }
  }, [api, id]);
  useEffect(() => { void load(); }, [load]);
  useLive(["doubts"], () => { void load(); });
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [conv?.messages.length]);
  const state = conv ? composerState(conv) : id ? { open: false as const, why: "" } : { open: true as const };
  const body = doubtText(text);
  const send = async () => {
    if (!body || busy) return;
    setBusy(true); setErr(null);
    try {
      const made = await api.sendDoubt(teacherRef, body);
      setText(""); setConv(made);
      if (!id) onMade(made.id);
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not send that"); }
    finally { setBusy(false); }
  };
  return (
    <div className="s-page s-thread">
      <header className="s-thread-head">
        <button type="button" className="s-link" onClick={onBack}>All doubts</button>
        <h1>{conv?.teacherName ?? name}</h1>
        <p className="s-meta">{subjectsLine(conv?.subjects ?? subjects)}</p>
      </header>
      {err && <p className="s-error" role="alert">{err}</p>}
      <div className="s-msgs" aria-live="polite">
        {conv?.messages.map((m) => (
          <p key={m.id} className={`s-msg ${m.mine ? "mine" : "theirs"}`}>
            <span data-ui-skip>{m.text}</span><time dateTime={m.at}>{sentAt(m.at)}</time>
          </p>
        ))}
        {conv && !conv.messages.length && <p className="s-empty">Nothing here yet.</p>}
        {!id && <p className="s-empty">Write your question. Only you and {name} can read it.</p>}
        <div ref={end} />
      </div>
      {state.open
        ? (
          <form className="s-composer" onSubmit={(e) => { e.preventDefault(); void send(); }}>
            <label htmlFor="doubt-text" className="sr-only">Your question</label>
            <textarea id="doubt-text" rows={2} maxLength={MAX_DOUBT} value={text} disabled={busy} placeholder="Write your question"
              onChange={(e) => setText(e.target.value)} />
            <button type="submit" className="s-btn" disabled={!body || busy}>{busy ? "Sending…" : "Send"}</button>
          </form>
        )
        : state.why && <p className="s-state" role="status">{state.why}</p>}
    </div>
  );
}

/**
 * Doubts: my teachers and my conversations, then one conversation with a box to write in.
 * `pick` opens straight into a teacher (from the Now page's Ask a doubt).
 */
export function StudentDoubts({ api, list, reload, pick, clearPick }: {
  api: StudentApi; list: DoubtList | null; reload: () => void; pick: string | null; clearPick: () => void;
}) {
  const [view, setView] = useState<View>({ kind: "list" });
  useBackClose(view.kind !== "list", () => { setView({ kind: "list" }); reload(); });
  useLive(["doubts"], reload);
  // A teacher chosen elsewhere opens their thread, or a blank one, once the list is known.
  useEffect(() => {
    if (!pick || !list) return;
    const t = list.threads.find((x) => x.ref === pick);
    setView(t ? { kind: "thread", id: t.id } : { kind: "new", ref: pick });
    clearPick();
  }, [pick, list, clearPick]);

  if (!list) return <div className="s-loading" aria-busy="true"><span /><span /><span /></div>;
  if (view.kind !== "list") {
    const t = view.kind === "thread" ? list.threads.find((x) => x.id === view.id) : undefined;
    const ref = view.kind === "new" ? view.ref : t?.ref ?? "";
    const who = list.teachers.find((x) => x.ref === ref);
    return (
      <Thread key={view.kind === "thread" ? view.id : `new-${view.ref}`} api={api} id={view.kind === "thread" ? view.id : null}
        teacherRef={ref} name={t?.teacherName ?? who?.name ?? "Teacher"} subjects={t?.subjects ?? who?.subjects ?? []}
        onBack={() => { setView({ kind: "list" }); reload(); }} onMade={(id) => { setView({ kind: "thread", id }); reload(); }} />
    );
  }
  const { threads, fresh } = doubtRows(list);
  return (
    <div className="s-page">
      <header className="s-hello"><h1>Doubts</h1><p>Ask a teacher. Only you and that teacher can read it.</p></header>
      {threads.length > 0 && (
        <section className="s-sec">
          <header className="s-sec-head"><h2>Your conversations</h2></header>
          <ul className="s-rows">
            {threads.map((t) => (
              <li key={t.id}>
                <button type="button" className={`s-row${t.unread ? " unread" : ""}`} onClick={() => setView({ kind: "thread", id: t.id })}>
                  <span className="s-row-ic"><Icon d={S_ICONS.doubts} /></span>
                  <span className="s-row-main">
                    <b>{t.teacherName}</b>
                    <small>{subjectsLine(t.subjects)}</small>
                    <span className="s-row-last">{lastWords(t)}</span>
                    {threadLabel(t) && <span className="s-tag bad">{threadLabel(t)}</span>}
                  </span>
                  <time dateTime={t.lastAt}>{sentAt(t.lastAt)}</time>
                  {t.unread && <span className="s-new">New</span>}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="s-sec">
        <header className="s-sec-head"><h2>Your teachers</h2></header>
        {fresh.length
          ? (
            <ul className="s-rows">
              {fresh.map((t) => (
                <li key={t.ref}>
                  <button type="button" className="s-row" onClick={() => setView({ kind: "new", ref: t.ref })}>
                    <span className="s-row-ic"><Icon d={S_ICONS.doubts} /></span>
                    <span className="s-row-main"><b>{t.name}</b><small>{subjectsLine(t.subjects)}</small></span>
                    <span className="s-link">Ask</span>
                  </button>
                </li>
              ))}
            </ul>
          )
          : <p className="s-empty">{threads.length ? "You have a conversation with each of your teachers." : "Your teachers will show here once your timetable is set."}</p>}
      </section>
    </div>
  );
}
