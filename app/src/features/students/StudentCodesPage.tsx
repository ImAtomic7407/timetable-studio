import { useEffect, useMemo, useState } from "react";
import { useLive } from "../../data/api/live";
import { useStore } from "../../store/store";
import {
  checkStudentCode, classCatalogue, countStudents, listStudents, renewStudentCode, studentCodes,
  type ClassStream, type PassCheck, type Student, type StudentQuery,
} from "../../data/api/students";
import { isBackendDomain } from "../../data/domains/registry";
import { Icon } from "../../ui/Icon";
import { Modal } from "../../ui/Modal";
import { QrCode } from "../../ui/QrCode";
import { PagedEnd } from "../admin/PagedEnd";
import { PAGE, usePaged } from "../admin/usePaged";
import { sectionOptions, streamOptions, yearOptions } from "./classes";
import { checkLine, groupCode } from "./codes";
import { SaveCardsModal } from "../cards/SaveCardsModal";
import { rootFolder } from "../cards/cardFiles";
import { gatherStudents } from "../cards/gather";
import { printPage } from "../../native/files";

const sorry = (e: unknown) => (e instanceof Error ? e.message : "That did not work");

/**
 * Each current student's QR code: their roll number written as 18 characters
 * (`@core/studentCode.ts`) plus a signature only the server can make
 * (backend `services/studentPass.ts`). Teachers scan it to mark the student
 * present; a code typed up for a friend is refused. It stays the same until
 * the office makes a new one (a lost or shared card), which stops the old one.
 * "Read a code" asks the server whose a code is and whether it still counts.
 */
export function StudentCodesPage() {
  if (!isBackendDomain("users")) {
    return (
      <div className="page scroll">
        <div className="page-head"><div><h1>Student QR codes</h1><p className="lede">Sign in on the college server to see this.</p></div></div>
      </div>
    );
  }
  return <Codes />;
}

function Codes() {
  const { toast } = useStore();
  const [catalogue, setCatalogue] = useState<ClassStream[]>([]);
  const [stream, setStream] = useState("");
  const [year, setYear] = useState<number | null>(null);
  const [section, setSection] = useState("");
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  const [tick, setTick] = useState(0);
  const [codes, setCodes] = useState<Map<string, string>>(new Map());
  const [renew, setRenew] = useState<Student | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => { classCatalogue().then(setCatalogue).catch(() => setCatalogue([])); }, [tick]);
  useEffect(() => { const t = setTimeout(() => setQ(typed.trim()), 250); return () => clearTimeout(t); }, [typed]);
  useLive(["students"], () => { setCodes(new Map()); setTick((t) => t + 1); });

  const query = useMemo(() => ({ stream: stream || undefined, year, section: section || undefined, q, status: "active" as const }), [stream, year, section, q]);
  const list = usePaged<Student>((before) => listStudents({ ...query, sort: "roll", before, limit: PAGE }), [query, tick]);

  // The codes of the students on screen, asked for as each page arrives.
  const missing = list.items.filter((s) => !codes.has(s.id)).map((s) => s.id);
  const missingKey = missing.join(",");
  useEffect(() => {
    if (!missingKey) return;
    let current = true;
    studentCodes(missingKey.split(","))
      .then((rows) => { if (current) setCodes((m) => { const n = new Map(m); for (const r of rows) n.set(r.studentId, r.code); return n; }); })
      .catch((e) => { if (current) toast(sorry(e), "bad"); });
    return () => { current = false; };
  }, [missingKey, toast]);

  return (
    <div className="page scroll sqr-page">
      <div className="page-head">
        <div>
          <h1>Student QR codes</h1>
        </div>
        <div className="page-head-tools">
          <button className="btn" onClick={() => setSaving(true)}><Icon name="save" size={14} /> Save cards to a folder</button>
          <button className="btn" onClick={() => void printPage()}><Icon name="print" size={14} /> Print these</button>
        </div>
      </div>

      <Reader />

      <div className="sqr-tools">
        <input className="input search" type="search" aria-label="Find a student" placeholder="Name or roll no." value={typed} onChange={(e) => setTyped(e.target.value)} />
        <select className="input" aria-label="Stream" value={stream} onChange={(e) => setStream(e.target.value)}>
          <option value="">Every stream</option>
          {streamOptions(catalogue).map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <select className="input" aria-label="Year" value={year ?? ""} onChange={(e) => setYear(e.target.value ? Number(e.target.value) : null)}>
          <option value="">Every year</option>
          {yearOptions(catalogue).map((y) => <option key={y} value={y}>Year {y}</option>)}
        </select>
        <select className="input" aria-label="Section" value={section} onChange={(e) => setSection(e.target.value)}>
          <option value="">Every section</option>
          {sectionOptions(catalogue).map((s) => <option key={s} value={s}>Section {s}</option>)}
        </select>
      </div>

      <ul className="sqr-grid" aria-busy={list.state === "loading" || undefined}>
        {list.items.map((s) => <CodeCard key={s.id} student={s} code={codes.get(s.id) ?? null} onRenew={() => setRenew(s)} />)}
      </ul>
      <PagedEnd list={list} nothing="No current students match." />

      {renew && (
        <RenewModal student={renew} onClose={() => setRenew(null)}
          onDone={(code) => { setCodes((m) => new Map(m).set(renew.id, code)); setRenew(null); toast(`New code made for ${renew.name}. Print their card again.`, "ok"); }} />
      )}
      {saving && <SaveStudentCards query={query} onClose={() => setSaving(false)} />}
    </div>
  );
}

export function CodeCard({ student, code, onRenew }: { student: Student; code: string | null; onRenew: () => void }) {
  return (
    <li className="sqr-card">
      {code ? <QrCode payload={code} fluid title={`QR code of ${student.name}`} /> : <span className="sqr-wait" aria-label="Loading the code" />}
      <b className="sqr-name">{student.name}</b>
      <span className="sqr-roll">{student.rollNo} · {student.streamCode} {student.year}{student.section}</span>
      {code && <code className="sqr-code">{groupCode(code)}</code>}
      <button type="button" className="btn ghost sm sqr-renew" onClick={onRenew}>New code</button>
    </li>
  );
}

/** Every student the filters find, one picture each, in a folder per class. */
function SaveStudentCards({ query, onClose }: { query: StudentQuery; onClose: () => void }) {
  const [total, setTotal] = useState<number | null>(null);
  useEffect(() => { countStudents(query).then(setTotal, () => setTotal(null)); }, [query]);
  const who = total === null ? "every student this list finds" : total === 1 ? "the 1 student this list finds" : `the ${total} students this list finds`;
  return (
    <SaveCardsModal title="Save student cards" onClose={onClose}
      gather={(step) => gatherStudents(query, step, { list: listStudents, codes: studentCodes })}>
      <p>One picture for each of {who}, with their QR code, name, roll no. and class, ready to print. Change the stream, year, section or search first to save fewer.</p>
      <p className="cards-path"><span>Saved as, for example</span>{rootFolder(new Date())} / Students / BCA 2 A / 26BCA235 Riya Sharma.png</p>
      <p className="ctl-hint">The pictures work like the cards: keep the folder where students cannot copy from it.</p>
    </SaveCardsModal>
  );
}

/** A new code for a lost or shared card: the old one stops marking attendance at once. */
function RenewModal({ student, onClose, onDone }: { student: Student; onClose: () => void; onDone: (code: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    setBusy(true); setError(null);
    try { onDone((await renewStudentCode(student.id)).code); } catch (e) { setError(sorry(e)); setBusy(false); }
  };
  return (
    <Modal
      title={`New code for ${student.name}`}
      subtitle={`${student.rollNo} · ${student.streamCode} year ${student.year} ${student.section}`}
      onClose={onClose}
      footer={<>
        <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>Cancel</button>
        <button type="button" className="btn primary" disabled={busy} onClick={() => void go()}>{busy ? "Making…" : "Make a new code"}</button>
      </>}
    >
      <p>Use this when a card is lost, or was lent to someone else. Their current card stops marking attendance at once, and they need the new card printed.</p>
      <p className="ctl-hint">Kept in the audit log.</p>
      {error && <div className="note bad" role="alert">{error}</div>}
    </Modal>
  );
}

/** Paste or type a code (or scan it into the box with a reader) and see whose it is and whether it still counts. */
function Reader() {
  const [text, setText] = useState("");
  const [said, setSaid] = useState<PassCheck | null | "checking">(null);
  const code = text.trim();

  useEffect(() => {
    if (!code) { setSaid(null); return; }
    let current = true;
    setSaid("checking");
    const t = setTimeout(() => {
      checkStudentCode(code)
        .then((r) => { if (current) setSaid(r); })
        .catch(() => { if (current) setSaid({ result: "not_a_code", student: null }); });
    }, 300);
    return () => { current = false; clearTimeout(t); };
  }, [code]);

  const line = !code ? { tone: undefined, text: "Paste a code to see whose it is." }
    : said === "checking" || said === null ? { tone: undefined, text: "Checking…" }
    : checkLine(said);

  return (
    <div className="sqr-reader">
      <label className="sqr-reader-field">
        <span>Read a code</span>
        <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder="27 letters and numbers" spellCheck={false} autoComplete="off" />
      </label>
      <p className="sqr-reader-line" data-tone={line.tone} aria-live="polite">{line.text}</p>
    </div>
  );
}
