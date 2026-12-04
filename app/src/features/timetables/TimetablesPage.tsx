import { useState } from "react";
import { useStore } from "../../store/store";
import { Modal } from "../../ui/Modal";
import { Icon } from "../../ui/Icon";
import { STAGE, type Timetable } from "../../domain/types";
import { GenerateModal } from "./GenerateModal";
import { PageName } from "../../shell/PageName";
import { AccessModal } from "./AccessModal";
import { listedNames, mayChangeTimetable } from "./editRights";

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

const LADDER = [
  { key: "draft", title: "Draft", body: "Setup and grid both open. Change teachers, rooms, subjects and rules, then rebuild the week as often as you like." },
  { key: "finalized", title: "Finalized", body: "A finished timetable you are keeping. Its setup is sealed; the grid can still be corrected, and any draft can import the setup back out of it." },
  { key: "published", title: "Published", body: "Live for everyone. Nothing about it can be tweaked — to move on, copy it into a new draft." },
] as const;

export function TimetablesPage() {
  const {
    snap, activeTimetable, openTimetable, newDraft, renameTimetable,
    duplicateTimetable, finalizeTimetable, reopenAsDraft, importConfigFrom,
    publishTimetable, deleteTimetable, permitted,
  } = useStore();

  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState<Timetable | null>(null);
  const [duplicating, setDuplicating] = useState<Timetable | null>(null);
  const [confirming, setConfirming] = useState<Timetable | null>(null);
  const [generating, setGenerating] = useState<Timetable | null>(null);
  const [importing, setImporting] = useState(false);
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [from, setFrom] = useState<string>("");
  const [whole, setWhole] = useState(false);
  const [importSource, setImportSource] = useState<string>("");
  const [choosing, setChoosing] = useState<Timetable | null>(null);

  if (!snap) return null;
  const filled = (t: Timetable) => Object.values(t.cells).filter((c) => c.subjectId).length;
  const canManage = permitted("timetable.manage");
  const canPublish = permitted("timetable.publish");
  const openIsDraft = activeTimetable?.status === "draft";

  return (
    <div className="page scroll">
      <PageName route="timetables" />

      <div className="ladder">
        {LADDER.map((s, i) => (
          <div key={s.key} className="ladder-step">
            <div className="ladder-head">
              <span className="ladder-n">{i + 1}</span>
              <span className={`status ${s.key}`}>{s.title}</span>
            </div>
            <p>{s.body}</p>
          </div>
        ))}
      </div>

      <div className="section-head">
        <h2>All copies</h2>
        <div className="rest">
          {canManage && openIsDraft && mayChangeTimetable(activeTimetable) && (
            <button className="btn" onClick={() => { setImportSource(""); setImporting(true); }}>
              <Icon name="link" size={14} /> Import setup into “{activeTimetable?.name}”
            </button>
          )}{" "}
          {canManage && (
          <button className="btn primary"
                  onClick={() => {
                    setName(""); setNote("");
                    setFrom(activeTimetable?.id ?? "");
                    setWhole(false);
                    setCreating(true);
                  }}>
            <Icon name="plus" size={14} /> New draft
          </button>
          )}
        </div>
      </div>

      <div className="table-wrap">
        <table className="data">
          <thead>
            <tr>
              <th>Name</th><th>Stage</th><th>Grid from</th><th>Setup from</th><th>Filled</th>
              <th>By</th><th>Updated</th><th />
            </tr>
          </thead>
          <tbody>
            {[...snap.timetables]
              .sort((a, b) => (a.status === "published" ? -1 : 0) - (b.status === "published" ? -1 : 0)
                || b.updatedAt.localeCompare(a.updatedAt))
              .map((t) => (
              <tr key={t.id}>
                <td className="name">
                  {t.name}
                  {t.id === snap.activeTimetableId && <span className="pill gold" style={{ marginLeft: 8 }}>open</span>}
                  {t.note && <div className="muted" style={{ fontSize: 12, marginTop: 3 }}>{t.note}</div>}
                  {t.access && t.status !== "published" && (
                    <div className="muted" style={{ fontSize: 12, marginTop: 3 }}>
                      {t.access.editAccess === "OPEN" ? "Anyone may change it"
                        : t.access.editors.length ? `Changed by ${listedNames(t.access)}` : "Only the developer changes it"}
                      {!t.access.canEdit && <span className="pill" style={{ marginLeft: 6 }}>view only</span>}
                    </div>
                  )}
                </td>
                <td>
                  <span className={`status ${t.status}`}>{t.status}</span>
                  <div className="muted" style={{ fontSize: 11, marginTop: 3 }}>{STAGE[t.status].blurb}</div>
                </td>
                <td className="muted">{t.basedOnName ?? "— blank —"}</td>
                <td className="muted">{t.configFromName ?? "— its own —"}</td>
                <td className="mono">{filled(t)}</td>
                <td className="muted">{t.createdBy}</td>
                <td className="mono muted">{when(t.updatedAt)}</td>
                <td className="actions">
                  <button className="btn sm" onClick={() => openTimetable(t.id)}>Open</button>{" "}
                  {canManage && t.access?.canChoose && t.status !== "published" && (
                    <><button className="btn sm ghost" onClick={() => setChoosing(t)}>Who may change</button>{" "}</>
                  )}
                  {canManage && !mayChangeTimetable(t) && (
                    <button className="btn sm ghost" onClick={() => { setName(`${t.name} copy`); setDuplicating(t); }}>Duplicate</button>
                  )}
                  {canManage && mayChangeTimetable(t) && (
                    <>
                      <button className="btn sm ghost" onClick={() => { setName(t.name); setRenaming(t); }}>Rename</button>{" "}
                      <button className="btn sm ghost" onClick={() => { setName(`${t.name} copy`); setDuplicating(t); }}>Duplicate</button>{" "}
                      {t.status === "draft" && (
                        <button className="btn sm" onClick={() => setGenerating(t)}>
                          <Icon name="play" size={12} /> Generate
                        </button>
                      )}{" "}
                      {t.status === "draft" && (
                        <button className="btn sm" onClick={() => finalizeTimetable(t.id)}
                                title="Seal the setup and keep this as a finished timetable">
                          Finalize
                        </button>
                      )}{" "}
                      {t.status === "finalized" && (
                        <button className="btn sm ghost" onClick={() => reopenAsDraft(t.id)}
                                title="Open the setup for changes again">
                          Reopen as draft
                        </button>
                      )}{" "}
                      {t.status === "finalized" && canPublish && (
                        <button className="btn sm" onClick={() => publishTimetable(t.id)}>Publish</button>
                      )}{" "}
                      {t.status !== "published" && (
                        <button className="btn sm danger" onClick={() => setConfirming(t)}>Delete</button>
                      )}
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {creating && (
        <Modal title="New draft"
               subtitle="A draft is yours to try things in. Copy a timetable to start from its week and its setup, or start empty."
               onClose={() => setCreating(false)}
               footer={
                 <>
                   <button className="btn ghost" onClick={() => setCreating(false)}>Cancel</button>
                   <button className="btn primary"
                           onClick={async () => {
                             await newDraft(name, { from: from || null, configFrom: from || null, note, wholeCollege: whole });
                             setCreating(false);
                           }}>
                     Create draft
                   </button>
                 </>
               }>
          <label className="field">
            <span>Name</span>
            <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Semester I — trial with fewer Saturday labs" />
          </label>
          <label className="field">
            <span>Which classes</span>
            <select value={whole ? "college" : "school"} onChange={(e) => setWhole(e.target.value === "college")}>
              <option value="school">BCA only</option>
              <option value="college">Whole college (BCA, B.Com, BSc)</option>
            </select>
            {whole && (
              <small className="muted">
                Starts from the college setup with every stream's teachers, rooms and classes.
                Generating it takes a few minutes.
              </small>
            )}
          </label>
          <label className="field">
            <span>Copy from</span>
            <select value={from} disabled={whole} onChange={(e) => setFrom(e.target.value)}>
              <option value="">Nothing: an empty week</option>
              {snap.timetables.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.status})</option>)}
            </select>
            <small className="muted">
              {from
                ? "Its week, teachers, rooms, subjects, per-class subjects and rules are all copied in. Changing them here never touches the timetable they came from, and the draft can be generated again."
                : "Starts with an empty week and the setup of the timetable that is open now."}
            </small>
          </label>
          <label className="field">
            <span>Note</span>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="What is this draft for?" />
          </label>
        </Modal>
      )}

      {choosing && <AccessModal timetable={choosing} onClose={() => setChoosing(null)} />}

      {importing && activeTimetable && (
        <Modal title={`Import a setup into “${activeTimetable.name}”`}
               subtitle="Replaces teachers, rooms, subjects, per-class subjects and rules. The grid is left exactly as it is."
               onClose={() => setImporting(false)}
               footer={
                 <>
                   <button className="btn ghost" onClick={() => setImporting(false)}>Cancel</button>
                   <button className="btn primary" disabled={!importSource}
                           onClick={async () => { await importConfigFrom(importSource); setImporting(false); }}>
                     Import setup
                   </button>
                 </>
               }>
          <label className="field">
            <span>Take the setup from</span>
            <select value={importSource} onChange={(e) => setImportSource(e.target.value)}>
              <option value="">Choose a timetable…</option>
              {snap.timetables.filter((t) => t.id !== activeTimetable.id)
                .map((t) => <option key={t.id} value={t.id}>{t.name} ({t.status})</option>)}
            </select>
          </label>
        </Modal>
      )}

      {renaming && (
        <Modal title="Rename" onClose={() => setRenaming(null)}
               footer={
                 <>
                   <button className="btn ghost" onClick={() => setRenaming(null)}>Cancel</button>
                   <button className="btn primary" onClick={async () => { await renameTimetable(renaming.id, name); setRenaming(null); }}>Save</button>
                 </>
               }>
          <label className="field"><span>Name</span>
            <input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
          </label>
        </Modal>
      )}

      {duplicating && (
        <Modal title="Duplicate" subtitle={`A new draft with the grid and the setup of “${duplicating.name}”.`}
               onClose={() => setDuplicating(null)}
               footer={
                 <>
                   <button className="btn ghost" onClick={() => setDuplicating(null)}>Cancel</button>
                   <button className="btn primary" onClick={async () => { await duplicateTimetable(duplicating.id, name); setDuplicating(null); }}>Duplicate</button>
                 </>
               }>
          <label className="field"><span>Name</span>
            <input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
          </label>
        </Modal>
      )}

      {confirming && (
        <Modal title={`Delete “${confirming.name}”?`} subtitle="This copy, its edits and its setup go for good."
               onClose={() => setConfirming(null)}
               footer={
                 <>
                   <button className="btn ghost" onClick={() => setConfirming(null)}>Keep it</button>
                   <button className="btn danger" onClick={async () => { await deleteTimetable(confirming.id); setConfirming(null); }}>Delete</button>
                 </>
               }>
          <p className="muted" style={{ margin: 0 }}>
            {Object.values(confirming.cells).filter((c) => c.subjectId).length} filled slots will be discarded.
          </p>
        </Modal>
      )}

      {generating && <GenerateModal timetable={generating} onClose={() => setGenerating(null)} />}
    </div>
  );
}
