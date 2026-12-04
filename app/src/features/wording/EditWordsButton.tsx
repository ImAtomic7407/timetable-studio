/** The small corner button that turns word editing on and off. Drawn only for someone who may change words. */
export function EditWordsButton({ allowed, editing, onToggle }: { allowed: boolean; editing: boolean; onToggle: () => void }) {
  if (!allowed) return null;
  return (
    <button type="button" className="wd-fab" data-ui-skip data-ui-studio aria-pressed={editing} onClick={onToggle}>
      {editing ? "Done" : "Edit words"}
    </button>
  );
}
