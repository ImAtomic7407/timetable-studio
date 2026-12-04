import { useEffect, useState } from "react";
import { useStore, type Route } from "../store/store";
import { Modal } from "../ui/Modal";
import { StudentProfilePage } from "../features/students/StudentProfile";
import { listStudentFields, type StudentField } from "../data/api/studentFields";
import { teacherLinks } from "./thingLinks";

/**
 * The card of whatever was clicked anywhere in the office (a student's name, a teacher's
 * name), drawn over the page. It is a place of its own, so back closes it and a link
 * inside it opens the page it names, with back coming here again.
 */
export function ThingCard() {
  const { thing, closeThing } = useStore();
  if (!thing) return null;
  return thing.kind === "student"
    ? <StudentCard key={thing.id} id={thing.id} onClose={closeThing} />
    : <TeacherCard key={thing.id} id={thing.id} onClose={closeThing} />;
}

function StudentCard({ id, onClose }: { id: string; onClose: () => void }) {
  const { serverKeys } = useStore();
  const [fields, setFields] = useState<StudentField[]>([]);
  useEffect(() => { listStudentFields().then(setFields).catch(() => setFields([])); }, []);
  return (
    <StudentProfilePage studentId={id} fields={fields} onClose={onClose}
      canContacts={!!serverKeys?.includes("students.contacts")}
      canAttendance={!!serverKeys?.includes("attendance.records")} />
  );
}

function TeacherCard({ id, onClose }: { id: string; onClose: () => void }) {
  const { maps, allowedRoutes, setRoute, setViewMode, setFocusTeacherId } = useStore();
  const t = maps.teachers.get(id);
  const subjects = (t?.primarySubjectIds ?? []).map((s) => maps.subjects.get(s)?.name).filter(Boolean).join(", ");
  const open = (r: Route, timetable: boolean) => {
    if (timetable) { setViewMode("teacher"); setFocusTeacherId(id); }
    setRoute(r, r === "teachers" ? { teacher: id } : undefined);
  };
  const links = teacherLinks(allowedRoutes);
  return (
    <Modal title={t?.name ?? "Teacher"} subtitle={[t?.department, subjects].filter(Boolean).join(" · ") || undefined}
      onClose={onClose} footer={<button className="btn" onClick={onClose}>Close</button>}>
      {links.length ? (
        <div className="thing-links">
          {links.map((l) => (
            <button key={l.route} className="thing-link" onClick={() => open(l.route, l.timetable)}>
              <strong>{l.label}</strong><span className="muted">{l.hint}</span>
            </button>
          ))}
        </div>
      ) : <p className="muted">Nothing more to open for this teacher.</p>}
    </Modal>
  );
}
