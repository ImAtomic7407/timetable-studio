import { describeRules, formatDate } from "@core";
import type { StudentField } from "../../data/api/studentFields";
import type { Draft } from "./fields";

type Props = {
  field: StudentField;
  value: Draft;
  disabled?: boolean;
  onChange: (value: Draft) => void;
};

const text = (v: Draft) => (Array.isArray(v) ? v.join(", ") : v);

/**
 * The input for one field, whatever its kind: what the rules allow decides which
 * control it is. Text typed here is only tidied and checked when saved (`cleanValue`),
 * so nothing is changed under the typing hand.
 */
export function FieldControl({ field, value, disabled = false, onChange }: Props) {
  const r = field.rules ?? {};
  const live = field.options.filter((o) => !o.archived);
  const held = new Set(Array.isArray(value) ? value : []);
  // An answer that is no longer offered stays visible so it can be seen and taken off, never newly chosen.
  const shown = field.options.filter((o) => !o.archived || held.has(o.id));
  const hint = describeRules(field);
  const id = `f-${field.id}`;

  const label = (
    <span>{field.label}{field.required && <b className="req" aria-label="must be filled in"> *</b>}</span>
  );

  if (field.kind === "CHOICE" && r.several) {
    return (
      <fieldset className="field choice-set" disabled={disabled}>
        <legend>{label}</legend>
        {shown.map((o) => (
          <label key={o.id} className="check">
            <input type="checkbox" checked={held.has(o.id)}
                   onChange={(e) => onChange(e.target.checked ? [...held, o.id] : [...held].filter((x) => x !== o.id))} />
            {o.label}{o.archived ? " (no longer offered)" : ""}
          </label>
        ))}
        {live.length === 0 && <p className="ctl-hint">No answers have been added to this field yet.</p>}
        <p className="ctl-hint">{hint}</p>
      </fieldset>
    );
  }

  if (field.kind === "CHOICE") {
    return (
      <label className="field" htmlFor={id}>{label}
        <select id={id} disabled={disabled} value={Array.isArray(value) ? value[0] ?? "" : ""} onChange={(e) => onChange(e.target.value ? [e.target.value] : [])}>
          <option value="">Not chosen</option>
          {shown.map((o) => <option key={o.id} value={o.id}>{o.label}{o.archived ? " (no longer offered)" : ""}</option>)}
        </select>
      </label>
    );
  }

  if (field.kind === "YES_NO") {
    return (
      <label className="field" htmlFor={id}>{label}
        <select id={id} disabled={disabled} value={text(value)} onChange={(e) => onChange(e.target.value)}>
          <option value="">Not said</option>
          <option value="yes">Yes</option>
          <option value="no">No</option>
        </select>
      </label>
    );
  }

  if (field.kind === "TEXT" && r.lines === "several") {
    return (
      <label className="field" htmlFor={id}>{label}
        <textarea id={id} rows={3} disabled={disabled} maxLength={r.maxLength} value={text(value)} onChange={(e) => onChange(e.target.value)} />
        {hint !== "Any text." && <p className="ctl-hint">{hint}</p>}
      </label>
    );
  }

  const input =
    field.kind === "NUMBER" ? { type: "text", inputMode: "decimal" as const, placeholder: (r.places ?? 0) > 0 ? `0.${"0".repeat(r.places!)}` : "0" }
    : field.kind === "DATE" ? { type: "text", inputMode: "numeric" as const, placeholder: formatDate("2027-03-05", r.style) }
    : field.kind === "PHONE" ? { type: "tel", inputMode: "tel" as const, placeholder: "98765 43210" }
    : field.kind === "EMAIL" ? { type: "email", inputMode: "email" as const, placeholder: "name@example.com" }
    : { type: "text", inputMode: (r.chars === "digits" ? "numeric" : "text") as "numeric" | "text", placeholder: "" };

  return (
    <label className="field" htmlFor={id}>{label}
      <input id={id} autoComplete="off" disabled={disabled} {...input} maxLength={field.kind === "TEXT" ? (r.groups?.length ? 40 : r.maxLength ?? 1000) : 120}
             value={text(value)} onChange={(e) => onChange(e.target.value)} />
      {hint !== "Any text." && <p className="ctl-hint">{hint}</p>}
    </label>
  );
}
