import { useEffect, useState } from "react";
import { useStore } from "../../store/store";
import { Grid } from "./Grid";
import { Inspector, type PanelTab } from "./Inspector";
import { StatusBar } from "./StatusBar";

/** Below this the editor's tool panel floats over the grid instead of sitting beside it. */
const NARROW_EDITOR = "(max-width: 900px)";

export function EditorPage() {
  const { undo, redo, editable } = useStore();
  // On a narrow screen the tools float over the grid, so they start tucked away.
  const [open, setOpen] = useState(() => !matchMedia(NARROW_EDITOR).matches);
  const [tab, setTab] = useState<PanelTab>("view");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = !!el && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        if (!editable) return;
        e.preventDefault();
        e.shiftKey ? redo() : undo();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || typing) return;
      if (e.key === "]") { e.preventDefault(); setOpen((v) => !v); }
      if (e.key.toLowerCase() === "f") { e.preventDefault(); setTab("find"); setOpen(true); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo, editable]);

  return (
    <div className="editor" data-inspect={open ? "open" : "closed"}>
      <div className="gridwrap scroll"><Grid /></div>
      <StatusBar />
      <Inspector tab={tab} setTab={setTab} open={open} setOpen={setOpen} />
    </div>
  );
}
