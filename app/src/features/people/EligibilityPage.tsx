import { useMemo, useState } from "react";
import { useStore } from "../../store/store";
import type { Subject, Teacher } from "../../domain/types";
import { Icon } from "../../ui/Icon";
import { PageName } from "../../shell/PageName";

type Mode = "subject" | "teacher";

export function EligibilityPage() {
  const { snap, maps, saveEntity, savePatch, permitted } = useStore();
  const [mode, setMode] = useState<Mode>("subject");
  const [q, setQ] = useState("");
  if (!snap) return null;
  const canEdit = permitted("curriculum.manage");
  const needle = q.trim().toLowerCase();

  /* ------------------------------------------------------------ by subject */
  const setEligible = (subjectId: string, ids: string[]) =>
    saveEntity("subjects", snap.subjects.map((s) => (s.id === subjectId ? { ...s, eligibleTeacherIds: ids } : s)),
      "curriculum.eligibility", `Eligibility changed for ${maps.subjects.get(subjectId)?.name}`);

  /* ------------------------------------------------------------ by teacher */
  const primaryOf = (t: Teacher) => t.primarySubjectIds ?? [];
  const eligibleOf = (t: Teacher) => snap.subjects.filter((s) => s.eligibleTeacherIds.includes(t.id));

  /**
   * One write covers both collections: the subject owns eligibility, the teacher
   * owns which of those subjects is their main load.
   */
  const assign = (teacher: Teacher, subjectId: string, rank: "primary" | "secondary" | "none") => {
    const subjects: Subject[] = snap.subjects.map((s) => {
      if (s.id !== subjectId) return s;
      const has = s.eligibleTeacherIds.includes(teacher.id);
      if (rank === "none") return { ...s, eligibleTeacherIds: s.eligibleTeacherIds.filter((x) => x !== teacher.id) };
      return has ? s : { ...s, eligibleTeacherIds: [...s.eligibleTeacherIds, teacher.id] };
    });
    const teachers: Teacher[] = snap.teachers.map((t) => {
      if (t.id !== teacher.id) return t;
      const primary = primaryOf(t).filter((x) => x !== subjectId);
      return { ...t, primarySubjectIds: rank === "primary" ? [...primary, subjectId] : primary };
    });
    const name = maps.subjects.get(subjectId)?.name ?? subjectId;
    savePatch({ subjects, teachers }, "curriculum.eligibility",
      rank === "none" ? `${teacher.name} no longer teaches ${name}`
                      : `${name} set as ${rank} for ${teacher.name}`);
  };

  const teacherCards = useMemo(() => {
    const list = snap.teachers.filter((t) =>
      !needle || t.name.toLowerCase().includes(needle) || t.department.toLowerCase().includes(needle));
    return list.map((t) => {
      const eligible = eligibleOf(t);
      const primaryIds = new Set(primaryOf(t));
      return {
        teacher: t,
        primary: eligible.filter((s) => primaryIds.has(s.id)),
        secondary: eligible.filter((s) => !primaryIds.has(s.id)),
        rest: snap.subjects.filter((s) => !s.eligibleTeacherIds.includes(t.id)),
      };
    });
  }, [snap, needle]);

  const subjectRows = snap.subjects.filter((s) =>
    !needle || s.name.toLowerCase().includes(needle) || s.code.toLowerCase().includes(needle));

  return (
    <div className="page scroll">
      <PageName route="eligibility" />
      <p className="lede">
        The editor offers these teachers first when you assign the subject, and warns when you pick
        someone who is not on the list. It does not stop you. A <b>primary</b> subject is one the
        teacher owns; a <b>secondary</b> one they can cover.
      </p>

      <div className="section-head">
        <h2>{mode === "subject" ? `${subjectRows.length} subjects` : `${teacherCards.length} teachers`}</h2>
        <div className="rest">
          <div className="segmented">
            <button aria-pressed={mode === "subject"} onClick={() => setMode("subject")}>By subject</button>
            <button aria-pressed={mode === "teacher"} onClick={() => setMode("teacher")}>By teacher</button>
          </div>
          <input className="input search"
                 placeholder={mode === "subject" ? "Search subject" : "Search teacher"}
                 value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>

      {mode === "subject" ? (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>Subject</th><th>Streams</th><th>Eligible teachers</th><th /></tr></thead>
            <tbody>
              {subjectRows.map((s) => (
                <tr key={s.id}>
                  <td className="name">{s.name}<div className="muted mono" style={{ fontSize: 11 }}>{s.code}</div></td>
                  <td className="muted">{s.programs.join(", ")}</td>
                  <td>
                    <div className="chips">
                      {s.eligibleTeacherIds.length === 0 && <span className="muted">Anyone</span>}
                      {s.eligibleTeacherIds.map((id) => {
                        const t = snap.teachers.find((x) => x.id === id);
                        const isPrimary = !!t && (t.primarySubjectIds ?? []).includes(s.id);
                        return (
                          <button key={id} className={`chip ${isPrimary ? "primary" : ""}`} disabled={!canEdit}
                                  title={`${isPrimary ? "Primary" : "Secondary"} — click to remove`}
                                  onClick={() => setEligible(s.id, s.eligibleTeacherIds.filter((x) => x !== id))}>
                            {t?.name ?? id} ×
                          </button>
                        );
                      })}
                    </div>
                  </td>
                  <td className="actions">
                    <select className="input" style={{ width: 190 }} value="" disabled={!canEdit}
                            onChange={(e) => e.target.value && setEligible(s.id, [...s.eligibleTeacherIds, e.target.value])}>
                      <option value="">Add teacher…</option>
                      {snap.teachers.filter((t) => !s.eligibleTeacherIds.includes(t.id))
                        .map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="cards">
          {teacherCards.map(({ teacher, primary, secondary, rest }) => (
            <article key={teacher.id} className="tcard">
              <header>
                <div style={{ minWidth: 0 }}>
                  <b>{teacher.name}</b>
                  <span>{teacher.department}</span>
                </div>
                <span className="pill mono" title="Primary + secondary subjects">
                  {primary.length}+{secondary.length}
                </span>
              </header>

              <div className="tcard-band">
                <span className="ctl-label">Primary</span>
                <div className="chips">
                  {primary.length === 0 && <span className="muted" style={{ fontSize: 12 }}>None set</span>}
                  {primary.map((s) => (
                    <span key={s.id} className="chip primary" title={s.name}>
                      {s.code}
                      <button disabled={!canEdit} title="Move to secondary"
                              onClick={() => assign(teacher, s.id, "secondary")}>↓</button>
                      <button disabled={!canEdit} title="Remove"
                              onClick={() => assign(teacher, s.id, "none")}>×</button>
                    </span>
                  ))}
                </div>
                <select className="input" value="" disabled={!canEdit}
                        onChange={(e) => e.target.value && assign(teacher, e.target.value, "primary")}>
                  <option value="">Add a primary subject…</option>
                  {[...secondary, ...rest].map((s) => (
                    <option key={s.id} value={s.id}>{s.name}{s.kind === "lab" ? " (lab)" : ""}</option>
                  ))}
                </select>
              </div>

              <div className="tcard-band">
                <span className="ctl-label">Secondary — can cover</span>
                <div className="chips">
                  {secondary.length === 0 && <span className="muted" style={{ fontSize: 12 }}>None set</span>}
                  {secondary.map((s) => (
                    <span key={s.id} className="chip" title={s.name}>
                      {s.code}
                      <button disabled={!canEdit} title="Make primary"
                              onClick={() => assign(teacher, s.id, "primary")}>↑</button>
                      <button disabled={!canEdit} title="Remove"
                              onClick={() => assign(teacher, s.id, "none")}>×</button>
                    </span>
                  ))}
                </div>
                <select className="input" value="" disabled={!canEdit}
                        onChange={(e) => e.target.value && assign(teacher, e.target.value, "secondary")}>
                  <option value="">Add a subject they can cover…</option>
                  {[...primary, ...rest].map((s) => (
                    <option key={s.id} value={s.id}>{s.name}{s.kind === "lab" ? " (lab)" : ""}</option>
                  ))}
                </select>
              </div>

              {primary.length === 0 && secondary.length === 0 && (
                <p className="tcard-note">
                  <Icon name="alert" size={13} /> Not listed for any subject yet.
                </p>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
