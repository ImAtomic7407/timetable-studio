import { useState } from "react";
import { useStore } from "../store/store";
import { Icon } from "../ui/Icon";
import { ROUTE_TITLES, navLabel } from "./nav";
import { Modal } from "../ui/Modal";
import { GenerateModal } from "../features/timetables/GenerateModal";
import { NotificationBell } from "./NotificationBell";
import { OfficeSearch } from "./OfficeSearch";

/** Pages that work on the open timetable. On a phone the bar keeps the timetable's
 *  chip and buttons only here; elsewhere it holds just the page name and the bell. */
const DRAFT_ROUTES = new Set<string>(["editor", "timetables", "conflicts", "rules", "variations"]);

export function TopBar() {
  const {
    route, sidebarMode, toggleSidebarVisible, activeTimetable, setRoute,
    saveTimetableAs, newDraft, permitted, violations, effectiveUser,
  } = useStore();
  const [saveOpen, setSaveOpen] = useState(false);
  const [draftOpen, setDraftOpen] = useState(false);
  const [generateOpen, setGenerateOpen] = useState(false);
  const [name, setName] = useState("");
  const [note, setNote] = useState("");

  const meta = ROUTE_TITLES[route];
  const title = navLabel(effectiveUser?.role, route, meta.title);
  const hard = violations.filter((v) => v.severity === "hard").length;
  // Generating is the draft's main action in the editor, so it takes the one gold button there.
  const canGenerate = route === "editor" && permitted("timetable.manage") && activeTimetable?.status === "draft";

  return (
    <header className={`top${DRAFT_ROUTES.has(route) ? " on-draft" : ""}`}>
      <button
        className="icon-btn"
        onClick={toggleSidebarVisible}
        aria-pressed={sidebarMode !== "hidden"}
        title={sidebarMode === "hidden" ? "Show the sidebar  \\" : "Hide the sidebar  \\"}
        aria-label={sidebarMode === "hidden" ? "Show the sidebar" : "Hide the sidebar"}
      >
        <Icon name="stream" />
      </button>

      <div className="top-title">
        <div className="page-title" title={title}>{title}</div>
      </div>

      <div className="top-right">
        <OfficeSearch />
        <NotificationBell />
        {activeTimetable && (
          <button className="doc-chip" onClick={() => setRoute("timetables")} title="Open saved timetables">
            <Icon name="layers" size={14} />
            <b>{activeTimetable.name}</b>
            <span className={`status ${activeTimetable.status}`}>{activeTimetable.status}</span>
          </button>
        )}
        {permitted("timetable.manage") && (
          <>
            {canGenerate && (
              <button className="btn sm primary" onClick={() => setGenerateOpen(true)} title="Generate" aria-label="Generate">
                <Icon name="play" size={14} /> <span className="lbl">Generate</span>
              </button>
            )}
            <button className="btn sm new-draft" onClick={() => { setName(""); setNote(""); setDraftOpen(true); }} title="New draft" aria-label="New draft">
              <Icon name="plus" size={14} /> <span className="lbl">New draft</span>
            </button>
            <button className={`btn sm${canGenerate ? "" : " primary"}`} onClick={() => { setName(`${activeTimetable?.name ?? "Timetable"} — copy`); setNote(""); setSaveOpen(true); }} title="Finalize as…" aria-label="Finalize as…">
              <Icon name="save" size={14} /> <span className="lbl">Finalize as…</span>
            </button>
          </>
        )}
      </div>

      {generateOpen && activeTimetable && (
        <GenerateModal timetable={activeTimetable} onClose={() => setGenerateOpen(false)} />
      )}

      {draftOpen && (
        <Modal
          title="Start a new draft"
          subtitle="A draft is a full, independent copy — the week and the setup behind it. Editing it never touches what is live."
          onClose={() => setDraftOpen(false)}
          footer={
            <>
              <button className="btn ghost" onClick={() => setDraftOpen(false)}>Cancel</button>
              <button className="btn" onClick={async () => { await newDraft(name || "Untitled draft", { from: null, note }); setDraftOpen(false); }}>
                Start empty
              </button>
              <button className="btn primary" onClick={async () => { await newDraft(name || "Untitled draft", { from: activeTimetable?.id ?? null, note }); setDraftOpen(false); }}>
                Copy “{activeTimetable?.name ?? "current"}”
              </button>
            </>
          }
        >
          <label className="field">
            <span>Name this draft</span>
            <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Semester I — evening shift trial" />
          </label>
          <label className="field">
            <span>Note (optional)</span>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="What are you trying out?" />
          </label>
        </Modal>
      )}

      {saveOpen && (
        <Modal
          title="Keep this as a finalized timetable"
          subtitle={hard > 0
            ? `${hard} hard conflict${hard === 1 ? "" : "s"} still open — you can finalize, but not publish.`
            : "A named copy whose setup is sealed. Publish it, or import its setup into a later draft."}
          onClose={() => setSaveOpen(false)}
          footer={
            <>
              <button className="btn ghost" onClick={() => setSaveOpen(false)}>Cancel</button>
              <button className="btn primary" onClick={async () => { await saveTimetableAs(name, note); setSaveOpen(false); }}>
                Finalize copy
              </button>
            </>
          }
        >
          <label className="field">
            <span>Name</span>
            <input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="field">
            <span>Note (optional)</span>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="What changed in this version?" />
          </label>
        </Modal>
      )}
    </header>
  );
}
