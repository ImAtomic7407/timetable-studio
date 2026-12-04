import { useEffect, useMemo } from "react";
import { useStore } from "../../store/store";
import { StudentApp } from "../studentApp/StudentApp";
import { viewApi } from "../studentApp/studentApi";

/**
 * What staff see after "View as" on a student: the student's own page, read
 * with the student's short sign-in. It sits over the screen the staff member
 * came from (which stays mounted), so the Users & roles tab and the filters
 * are exactly as they left them. Closing it ends the short sign-in.
 */
export function StudentView() {
  const { studentView, stopViewingStudent } = useStore();
  const token = studentView?.token;
  const api = useMemo(() => (token ? viewApi(token) : null), [token]);
  useEffect(() => {
    if (!token) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") stopViewingStudent(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [token, stopViewingStudent]);

  if (!studentView || !api) return null;
  return (
    <div role="dialog" aria-modal="true" aria-label={`Viewing as ${studentView.name}`}>
      <StudentApp api={api} viewing={{ name: studentView.name, onClose: stopViewingStudent }} />
    </div>
  );
}
