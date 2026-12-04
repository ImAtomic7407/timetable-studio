import { useCallback, useMemo, useState } from "react";
import { useStore } from "../store/store";
import { Icon } from "../ui/Icon";
import { SearchPalette, useSearchKey } from "../ui/SearchPalette";
import type { Hit } from "../ui/search";
import { listStudents } from "../data/api/students";
import { navLabel } from "./nav";
import { officeItems, opensFor, studentHit } from "./searchItems";

/** The office's search button (top bar) and box: pages, teachers, classes, rooms, subjects and students. */
export function OfficeSearch() {
  const { snap, allowedRoutes, effectiveUser, setRoute, openThing } = useStore();
  const [open, setOpen] = useState(false);
  useSearchKey(() => setOpen(true));
  const role = effectiveUser?.role;
  const items = useMemo(() => officeItems({
    routes: allowedRoutes,
    label: (r, f) => navLabel(role, r, f),
    teachers: snap?.teachers ?? [],
    sections: snap?.sections ?? [],
    rooms: snap?.rooms ?? [],
    subjects: snap?.subjects ?? [],
  }), [allowedRoutes, role, snap]);
  const seesStudents = allowedRoutes.includes("students");
  const find = useCallback(async (q: string) => (await listStudents({ q: q.trim(), limit: 6 })).map(studentHit), []);
  const pick = (h: Hit) => {
    const to = opensFor(h.id, allowedRoutes);
    if (!to) return;
    if (to.kind === "page") setRoute(to.route, to.focus);
    else openThing(to.thing);
  };
  return (
    <>
      <button type="button" className="icon-btn" onClick={() => setOpen(true)} aria-label="Search" title="Search  Ctrl K" aria-keyshortcuts="Control+K Meta+K">
        <Icon name="search" />
      </button>
      <SearchPalette open={open} onClose={() => setOpen(false)} items={items} find={seesStudents ? find : undefined} onPick={pick}
        placeholder={seesStudents ? "Search pages, students, teachers, classes" : "Search pages, teachers, classes"} />
    </>
  );
}
