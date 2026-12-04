import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useStore } from "../../store/store";
import { noticesApi } from "../ops/leaveApi";
import { useTeacher } from "./TeacherApp";
import { MIN_DECLINE_NOTE, serverSession, teacherApi, type Message, type MyCover } from "./teacherApi";
import { ACTION_LABEL, DECLINE_REASONS, chatRows, coverAnchors, coverState, type CoverAction, type Side, needsRead, scrollPlan } from "./chat";
import { clockOf } from "./day";
import { tick } from "./tick";
import { useLive } from "../../data/api/live";
import { ForYou } from "./OfficeNoticeSheet";
import { officeNoticesApi, type OfficeNotice } from "./officeNotices";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const when = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });

/**
 * The teacher's conversation with the office, laid out like a chat: their own
 * lines on the right, the office's on the left. What the office sends —
 * a message, a leave answer, a cover — arrives here, and a cover's buttons sit
 * under the note that gave it.
 */
export function TeacherMessages() {
  const { impersonating } = useStore();
  const t = useTeacher();
  const live = serverSession() && !impersonating;
  const [thread, setThread] = useState<Message[] | null>(null);
  const [covers, setCovers] = useState<MyCover[]>([]);
  const [pulse, setPulse] = useState(0);
  useLive(["messages", "cover"], () => setPulse((n) => n + 1));
  // Notices the office sent to this teacher by name, above the chat.
  const [forYou, setForYou] = useState<OfficeNotice[]>([]);
  const [noticePulse, setNoticePulse] = useState(0);
  useLive(["class-board"], () => setNoticePulse((n) => n + 1));
  useEffect(() => {
    if (!live) { setForYou([]); return; }
    let on = true;
    officeNoticesApi.list().then((l) => { if (on) setForYou(l); }, () => { /* the list stays as it was */ });
    return () => { on = false; };
  }, [live, noticePulse, t.stamp]);
  const [error, setError] = useState<string | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const [draft, setDraft] = useState("");
  const [lit, setLit] = useState<string | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!live) return;
    let on = true;
    const load = async () => {
      try {
        const got = await teacherApi.thread();
        const m = needsRead(got) ? await teacherApi.read() : got;
        const ids = [...coverAnchors(m).keys()];
        const [named, today] = await Promise.all([
          ids.length ? teacherApi.coversById(ids).catch(() => [] as MyCover[]) : [],
          teacherApi.covers().catch(() => [] as MyCover[]),
        ]);
        if (!on) return;
        setThread((prev) => {
          if (prev) {
            const had = new Set(prev.map((x) => x.id));
            const add = m.filter((x) => !had.has(x.id) && x.from === "office").map((x) => x.id);
            if (add.length) { setFresh(new Set(add)); tick(true); }
          }
          return m;
        });
        setCovers([...new Map([...today, ...named].map((c) => [c.id, c])).values()]);
        setError(null);
      } catch (e) { if (on) setError(errText(e)); }
    };
    void load();
    return () => { on = false; };
  }, [live, t.stamp, pulse]);

  // Everything the office sends is in the chat, so opening it reads the notices too.
  const { notices, setNotices } = t;
  const unread = notices?.unread ?? 0;
  useEffect(() => {
    if (live && unread) void noticesApi.readAll().then(setNotices).catch(() => {});
  }, [live, unread, setNotices]);

  // Opened for a cover (from a pop-up, Today or My week): bring its note into view.
  const { focusCover, clearFocus } = t;
  const target = focusCover ?? t.declineId;
  const placed = useRef<string | null>(null);
  const atBottom = useRef(true);
  useLayoutEffect(() => {
    const b = body.current; if (!b || !thread) return;
    const el = target ? b.querySelector<HTMLElement>(`[data-cover="${CSS.escape(target)}"]`) : null;
    const last = thread.at(-1);
    const plan = scrollPlan(placed.current, {
      target, lastId: last?.id, lastMine: last?.from === "teacher", found: !!el,
      nearBottom: atBottom.current,
    });
    placed.current = plan.placed;
    if (plan.to === "cover") el?.scrollIntoView({ block: "center" });
    else if (plan.to === "bottom") b.scrollTop = b.scrollHeight;
  }, [thread, covers, target]);
  useEffect(() => {
    if (!focusCover || !thread) return;
    setLit(focusCover); clearFocus();
    const x = setTimeout(() => setLit(null), 4000);
    return () => clearTimeout(x);
  }, [focusCover, thread, clearFocus]);

  const merge = (next: MyCover[]) => setCovers((cs) => [...new Map([...cs, ...next].map((c) => [c.id, c])).values()]);
  const act = async (c: MyCover, a: CoverAction) => {
    if (a === "accept") { merge(await teacherApi.accept(c.id)); setThread(await teacherApi.thread()); }
    else if (a === "reply") { setDraft(`About period ${c.period} on ${when(c.date)}: `); requestAnimationFrame(() => composer.current?.focus()); }
    else if (a === "week") t.go("timetable", { cover: c.id });
  };
  const decline = async (c: MyCover, note: string) => {
    merge(await teacherApi.decline(c.id, note));
    setThread(await teacherApi.thread());
    t.say({ title: "Sent to the office", body: `Period ${c.period} stays on your day until they answer.` });
  };
  const send = async (text: string) => { setThread(await teacherApi.send(text)); };

  const rows = thread ? chatRows(thread, covers) : [];
  const card = (c: MyCover) => (
    <CoverCard cover={c} opening={t.declineId === c.id} onOpened={t.clearDecline}
      onAction={(a) => act(c, a)} onDecline={(note) => decline(c, note)} />
  );

  return (
    <div className="msgs">
      <section className="thread">
        <div className="thead">
          <span className="tavatar">O</span>
          <div><b>The office</b><p>Registrar and timetable office</p></div>
        </div>
        <div className="tbody" ref={body}
          onScroll={(e) => { const b = e.currentTarget; atBottom.current = b.scrollHeight - b.scrollTop - b.clientHeight < 120; }}>
          <ForYou notices={forYou} onOpen={t.openOfficeNotice} />
          {!live
            ? <div className="t-empty"><b>{impersonating ? "Messages stay private" : "Not connected to the office"}</b>
                {impersonating
                  ? `This is ${impersonating.name}’s conversation with the office. Only they can read and send it.`
                  : "Sign in on the college server to write to the office and see your cover."}</div>
            : thread === null
              ? (error ? <p className="err">{error}</p> : null)
              : rows.length === 0
                ? <div className="t-empty"><b>No messages yet</b></div>
                : rows.map((r) => r.type === "day"
                    ? <div key={r.key} className="dsep">{r.label}</div>
                    : r.type === "cover"
                      ? <Bubble key={r.key} side="them" by="The office" tag="Cover" coverId={r.cover.id} lit={lit === r.cover.id}>
                          You’re covering period {r.cover.period} for {r.cover.absentName}.{card(r.cover)}
                        </Bubble>
                      : <Bubble key={r.key} side={r.side} m={r.m} fresh={fresh.has(r.m.id)}
                          coverId={r.cover?.id} lit={!!r.cover && lit === r.cover.id}>
                          {r.m.body}{r.cover && card(r.cover)}
                        </Bubble>)}
        </div>
        {live && <Composer text={draft} setText={setDraft} onSend={send} ta={composer} />}
      </section>
    </div>
  );
}

const TAG: Partial<Record<Message["kind"], string>> = {
  notice: "Notice", "cover.accepted": "Cover", "cover.declined": "Asked to be let off", "cover.answer": "Cover",
};

/** One line of the chat: the teacher's on the right, the office's on the left. */
export function Bubble({ side, m, by, tag, coverId, fresh, lit, children }: {
  side: Side; m?: Message; by?: string; tag?: string; coverId?: string; fresh?: boolean; lit?: boolean; children: React.ReactNode;
}) {
  const label = tag ?? (m ? (m.coverId && m.kind === "notice" ? "Cover" : TAG[m.kind]) : undefined);
  return (
    <div className={`bub ${side}${label ? " note" : ""}${fresh ? " in" : ""}${lit ? " focus" : ""}`} data-side={side} data-cover={coverId} data-ui-skip={m ? "" : undefined}>
      {(side === "them" || label) && (
        <div className="by">{side === "them" && (m?.authorName ?? by ?? "The office")}{label && <span className="tag">{label}</span>}</div>
      )}
      {children}
      {m && <span className="at">{clockOf(m.createdAt)}{side === "me" ? (m.read ? " · Seen" : " · Sent") : ""}</span>}
    </div>
  );
}

function Composer({ text, setText, onSend, ta }: {
  text: string; setText: (s: string) => void; onSend: (text: string) => Promise<void>; ta: React.RefObject<HTMLTextAreaElement | null>;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const v = text.trim(); if (!v || busy) return;
    setBusy(true); setErr(null);
    try { await onSend(v); setText(""); if (ta.current) ta.current.style.height = "auto"; }
    catch (x) { setErr(errText(x)); }
    finally { setBusy(false); }
  };
  return (
    <form className="composer" onSubmit={submit}>
      <textarea ref={ta} rows={1} value={text} placeholder="Write to the office" aria-label="Message to the office"
        aria-invalid={!!err || undefined} title={err ?? undefined}
        onChange={(e) => { setText(e.target.value); e.target.style.height = "auto"; e.target.style.height = Math.min(e.target.scrollHeight, 140) + "px"; }}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void submit(); } }} />
      <button className="tb primary" type="submit" disabled={busy || !text.trim()}>{busy ? "Sending…" : "Send"}</button>
    </form>
  );
}

/** A cover's details and buttons, under the office's note that gave it. */
export function CoverCard({ cover: c, opening = false, onOpened, onAction, onDecline }: {
  cover: MyCover; opening?: boolean; onOpened?: () => void;
  onAction: (a: CoverAction) => Promise<void>; onDecline: (note: string) => Promise<void>;
}) {
  const [declining, setDeclining] = useState(opening);
  const [writing, setWriting] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<CoverAction | string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const reason = useRef<HTMLTextAreaElement>(null);
  const { status, actions } = coverState(c);

  useEffect(() => {
    if (!opening) return;
    setDeclining(true);
    onOpened?.();
  }, [opening, onOpened]);

  const run = async (a: CoverAction) => {
    if (a === "decline") { setDeclining(true); return; }
    setBusy(a); setErr(null);
    try { await onAction(a); } catch (x) { setErr(errText(x)); } finally { setBusy(null); }
  };
  const close = () => { setDeclining(false); setWriting(false); setNote(""); };
  // A reason tapped is sent at once; the teacher can still take the cover while the office decides.
  const ask = async (why: string) => {
    if (busy) return;
    setBusy(why); setErr(null);
    try { await onDecline(why); close(); }
    catch (x) { setErr(errText(x)); }
    finally { setBusy(null); }
  };
  const n = note.trim().length;
  const send = (e: React.FormEvent) => { e.preventDefault(); if (n >= MIN_DECLINE_NOTE) void ask(note.trim()); };

  return (
    <div className="cvcard">
      <dl>
        <div><dt>When</dt><dd className="num">{when(c.date)} · P{c.period} · {c.start}–{c.end}</dd></div>
        <div><dt>Class</dt><dd>{c.sectionName}</dd></div>
        <div><dt>Subject</dt><dd>{c.subjectName}</dd></div>
        <div><dt>Room</dt><dd>{c.roomName ?? "—"}</dd></div>
      </dl>
      <p className={`cvstate${c.accepted && !c.declined ? " ok" : ""}`}>{status}</p>
      {c.declined && !c.declined.answer && <div className="quote">{c.declined.note}</div>}
      {declining && actions.includes("decline")
        ? <div className="decline">
            <p className="ask">Why can’t you take it?</p>
            {writing
              ? <form onSubmit={send}>
                  <textarea aria-label="Your reason" ref={reason} rows={2} value={note} autoFocus onChange={(e) => setNote(e.target.value)}
                    placeholder="Your reason" />
                  <div className="row">
                    <span className="count">{n < MIN_DECLINE_NOTE ? `${MIN_DECLINE_NOTE - n} more characters needed` : "The registrar will see this"}</span>
                    <button type="button" className="tb sm" onClick={() => setWriting(false)}>Back</button>
                    <button className="tb sm primary" disabled={n < MIN_DECLINE_NOTE || !!busy}>{busy ? "Sending…" : "Send"}</button>
                  </div>
                </form>
              : <div className="reasons">
                  {DECLINE_REASONS.map((r) => (
                    <button key={r} type="button" data-reason className="tb sm" disabled={!!busy} onClick={() => void ask(r)}>{busy === r ? "Sending…" : r}</button>
                  ))}
                  <button type="button" className="tb sm quiet" disabled={!!busy} onClick={() => setWriting(true)}>Write my own</button>
                </div>}
            {err && <p className="err">{err}</p>}
            <button type="button" className="tb sm quiet keep" onClick={close}>I’ll keep the cover</button>
          </div>
        : <div className="cvact">
            {actions.map((a) => (
              <button key={a} type="button" data-action={a} className={`tb sm${a === "accept" ? " primary" : ""}`} disabled={!!busy} onClick={() => void run(a)}>
                {busy === a ? "…" : ACTION_LABEL[a]}
              </button>
            ))}
            {err && <p className="err">{err}</p>}
          </div>}
    </div>
  );
}
