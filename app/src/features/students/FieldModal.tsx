import { useMemo, useState } from "react";
import { cleanValue, DATE_STYLES, FIELD_KINDS, FIELD_LIMITS, formatDate, formatValue, type FieldKind } from "@core";
import { Modal } from "../../ui/Modal";
import { Icon } from "../../ui/Icon";
import {
  addFieldOption, addStudentField, changeFieldOption, changeStudentField, orderFieldOptions,
  type FieldUsage, type StudentField,
} from "../../data/api/studentFields";
import { FieldControl } from "./FieldControl";
import type { Draft } from "./fields";
import {
  blankOption, canFilterHeading, canGoOnCard, canSearch, formFromField, hasOptions, inputFromForm, KIND_BLURB, kindWord, newFieldForm, previewField,
  seats, type FieldForm, type OptionForm, type RuleForm,
} from "./fieldSettings";

type Props = {
  /** The field being changed; none when adding. */
  field?: StudentField;
  /** All the fields, for the limits. */
  fields: StudentField[];
  usage?: FieldUsage;
  /** After saving: the page reloads the fields and this closes. */
  onSaved: () => void;
  onClose: () => void;
  toast: (text: string, tone?: "ok" | "bad" | "info") => void;
};

const sorry = (e: unknown) => (e instanceof Error ? e.message : "That did not work");

/** A kept answer may be longer than it reads: "1 answer", "3 answers". */
const answers = (n: number, club = false) => (club ? `${n} member${n === 1 ? "" : "s"}` : `${n} answer${n === 1 ? "" : "s"}`);

/**
 * Add a field, or change one. Choose a kind and only the rules that kind has are
 * shown; the box at the bottom is the field as a student's form will show it, and
 * typing in it uses the same checks the server uses, so what works here works there.
 * The six contact details the system always had can only be shown, hidden and made
 * required. A field's kind cannot change once it exists: make a new one and archive this.
 */
export function FieldModal({ field, fields, usage, onSaved, onClose, toast }: Props) {
  const [f, setF] = useState<FieldForm>(() => (field ? formFromField(field) : newFieldForm()));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState<Draft>("");
  const builtIn = field?.builtIn ?? false;

  const rule = <K extends keyof RuleForm>(key: K, value: RuleForm[K]) => setF((cur) => ({ ...cur, rules: { ...cur.rules, [key]: value } }));
  const on = <K extends keyof FieldForm>(key: K, value: FieldForm[K]) => setF((cur) => ({ ...cur, [key]: value }));

  const others = fields.filter((x) => !x.archived && x.id !== field?.id);
  const columnsFull = others.filter((x) => x.showInList).length >= FIELD_LIMITS.listColumns;
  const fieldsFull = !field && others.length >= FIELD_LIMITS.activeFields;

  const preview = useMemo(() => previewField(f), [f]);
  const result = useMemo(() => {
    if (!preview || preview.kind === "MEMBERSHIP") return null;
    const cleaned = cleanValue(preview, tried);
    if ("error" in cleaned) return { error: cleaned.error };
    return { kept: cleaned.value === null ? "" : formatValue(preview, cleaned.value) };
  }, [preview, tried]);

  const pickKind = (kind: FieldKind) => { setF((cur) => ({ ...cur, kind, options: hasOptions(kind) && cur.options.length === 0 ? [blankOption()] : cur.options })); setTried(kind === "CHOICE" ? [] : ""); };

  const save = async () => {
    setError(null);
    if (builtIn && field) {
      setBusy(true);
      try {
        await changeStudentField(field.id, { showInList: f.showInList, required: f.required, ...(canGoOnCard(field) ? { onCard: f.onCard } : {}), version: field.version });
        toast(`${field.label} saved`, "ok"); onSaved();
      } catch (e) { setError(sorry(e)); setBusy(false); }
      return;
    }
    const made = inputFromForm(f);
    if ("error" in made) return setError(made.error);
    setBusy(true);
    try {
      if (!field) {
        await addStudentField(made.input);
        toast(`${made.input.label} added`, "ok");
      } else {
        const { kind: _kind, options: _options, ...patch } = made.input;
        const saved = await changeStudentField(field.id, { ...patch, version: field.version });
        if (hasOptions(field.kind)) await syncOptions(field, f.options);
        const misfits = saved.misfits ?? 0;
        toast(misfits > 0 ? `${field.label} saved. ${answers(misfits)} no longer fit the new rule; they are kept.` : `${made.input.label} saved`, misfits > 0 ? "info" : "ok");
      }
      onSaved();
    } catch (e) { setError(sorry(e)); setBusy(false); }
  };

  const title = field ? (builtIn ? `${field.label}` : "Change a field") : "Add a field";
  return (
    <Modal
      title={title}
      subtitle={builtIn ? "A detail the system always had. It can be shown in the list and made required." : field ? "Changes show on the student form and the list at once." : "It will show on the student form, and in the list if you choose."}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>Cancel</button>
          <button type="submit" form="field-form" className="btn primary" disabled={busy || fieldsFull}>{field ? "Save" : "Add field"}</button>
        </>
      )}
    >
      <form id="field-form" className="field-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {fieldsFull && <div className="note bad" role="alert">There are already {FIELD_LIMITS.activeFields} fields. Archive one you no longer use to add another.</div>}

        {!builtIn && (
          <label className="field"><span>Name</span>
            <input required maxLength={FIELD_LIMITS.label} autoFocus={!field} disabled={busy} value={f.label} placeholder="Aadhaar number, Hostel room, Sports club…" onChange={(e) => on("label", e.target.value)} />
            <p className="ctl-hint">This is what the form and the column heading say.</p>
          </label>
        )}

        {!builtIn && !field && (
          <fieldset className="kind-list">
            <legend>What kind of answer is it?</legend>
            {FIELD_KINDS.map((k) => (
              <label key={k} className="kind-row" data-on={f.kind === k || undefined}>
                <input type="radio" name="kind" value={k} checked={f.kind === k} disabled={busy} onChange={() => pickKind(k)} />
                <span><b>{kindWord(k)}</b><i>{KIND_BLURB[k]}</i></span>
              </label>
            ))}
          </fieldset>
        )}
        {field && !builtIn && (
          <p className="roll-fixed"><span><b>{kindWord(field.kind)}</b></span>
            <span className="ctl-hint">The kind cannot change once a field exists. To use another kind, make a new field and archive this one.</span></p>
        )}

        {!builtIn && f.kind === "TEXT" && (
          <fieldset className="form-group"><legend>What it accepts</legend>
            <div className="form-grid">
              <label className="field"><span>Characters</span>
                <select disabled={busy} value={f.rules.chars} onChange={(e) => rule("chars", e.target.value as RuleForm["chars"])}>
                  <option value="any">Anything</option><option value="letters">Letters only</option><option value="digits">Digits only</option><option value="both">Letters and digits only</option>
                </select>
              </label>
              <label className="field"><span>Longest</span>
                <input inputMode="numeric" disabled={busy || !!f.rules.groups.trim()} value={f.rules.maxLength} placeholder="No limit" onChange={(e) => rule("maxLength", e.target.value)} />
              </label>
              <label className="field"><span>Lines</span>
                <select disabled={busy} value={f.rules.lines} onChange={(e) => rule("lines", e.target.value as RuleForm["lines"])}>
                  <option value="one">One line</option><option value="several">Several lines</option>
                </select>
              </label>
            </div>
            <div className="form-grid">
              <label className="field"><span>Space it out in groups of</span>
                <input inputMode="numeric" disabled={busy} value={f.rules.groups} placeholder="4, 4, 4" onChange={(e) => rule("groups", e.target.value)} />
                <p className="ctl-hint">For a number like 1234 5678 9012. It must then be exactly that long, and the spaces are put in for you.</p>
              </label>
              <label className="field"><span>Put between groups</span>
                <select disabled={busy || !f.rules.groups.trim()} value={f.rules.groupWith} onChange={(e) => rule("groupWith", e.target.value as RuleForm["groupWith"])}>
                  <option value="space">A space</option><option value="dash">A dash</option>
                </select>
              </label>
            </div>
            <label className="check"><input type="checkbox" checked={f.rules.capitals} disabled={busy} onChange={(e) => rule("capitals", e.target.checked)} />Keep it in capital letters</label>
          </fieldset>
        )}

        {!builtIn && f.kind === "NUMBER" && (
          <fieldset className="form-group"><legend>What it accepts</legend>
            <div className="form-grid">
              <label className="field"><span>Decimal places</span>
                <select disabled={busy} value={f.rules.places} onChange={(e) => rule("places", e.target.value)}>
                  <option value="0">None, a whole number</option>{[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
              <label className="field"><span>Lowest</span><input inputMode="decimal" disabled={busy} value={f.rules.lowest} placeholder="No lowest" onChange={(e) => rule("lowest", e.target.value)} /></label>
              <label className="field"><span>Highest</span><input inputMode="decimal" disabled={busy} value={f.rules.highest} placeholder="No highest" onChange={(e) => rule("highest", e.target.value)} /></label>
            </div>
          </fieldset>
        )}

        {!builtIn && f.kind === "DATE" && (
          <fieldset className="form-group"><legend>What it accepts</legend>
            <label className="field"><span>Written like</span>
              <select disabled={busy} value={f.rules.style} onChange={(e) => rule("style", e.target.value as RuleForm["style"])}>
                {DATE_STYLES.map((s) => <option key={s} value={s}>{formatDate("2027-03-05", s)}   ({s})</option>)}
              </select>
              <p className="ctl-hint">How it is typed and shown. Changing it later never changes the dates already kept.</p>
            </label>
            <label className="check"><input type="checkbox" checked={f.rules.notFuture} disabled={busy} onChange={(e) => rule("notFuture", e.target.checked)} />Not later than today</label>
            <label className="field"><span>Not before</span>
              <input type="date" disabled={busy} value={f.rules.notBefore} onChange={(e) => rule("notBefore", e.target.value)} />
            </label>
          </fieldset>
        )}

        {!builtIn && hasOptions(f.kind) && (
          <fieldset className="form-group">
            <legend>{f.kind === "MEMBERSHIP" ? "Clubs students can join" : "Answers to choose from"}</legend>
            <label className="check"><input type="checkbox" checked={f.rules.several} disabled={busy} onChange={(e) => rule("several", e.target.checked)} />
              {f.kind === "MEMBERSHIP" ? "A student can be in several at once" : "More than one answer can be chosen"}</label>
            {f.kind === "MEMBERSHIP" && (
              <label className="check"><input type="checkbox" checked={f.rules.needsConfirm} disabled={busy} onChange={(e) => rule("needsConfirm", e.target.checked)} />
                Staff must confirm each one, for example after the fee is paid at the office</label>
            )}
            <OptionsEditor kind={f.kind} options={f.options} usage={usage} disabled={busy} onChange={(o) => on("options", o)} />
          </fieldset>
        )}

        <fieldset className="form-group"><legend>Where it shows</legend>
          <label className="check"><input type="checkbox" checked={f.showInList} disabled={busy || (columnsFull && !f.showInList)} onChange={(e) => on("showInList", e.target.checked)} />
            A column in the student list{columnsFull && !f.showInList ? ` (the list already has ${FIELD_LIMITS.listColumns} columns)` : ""}</label>
          {!builtIn && canFilterHeading(f.kind) && (
            <label className="check"><input type="checkbox" checked={f.inHeading} disabled={busy || !f.showInList} onChange={(e) => on("inHeading", e.target.checked)} />A filter list in the column heading</label>
          )}
          {!builtIn && canSearch(f.kind) && (
            <label className="check"><input type="checkbox" checked={f.searchable} disabled={busy} onChange={(e) => on("searchable", e.target.checked)} />The search box looks in it</label>
          )}
          <label className="check"><input type="checkbox" checked={f.required} disabled={busy} onChange={(e) => on("required", e.target.checked)} />Must be filled in whenever a student is added or this field is changed</label>
          {canGoOnCard({ builtIn: field?.builtIn ?? null }) && (
            <label className="check"><input type="checkbox" checked={f.onCard} disabled={busy} onChange={(e) => on("onCard", e.target.checked)} />On the student's card</label>
          )}
          {!builtIn && (
            <label className="check"><input type="checkbox" checked={f.private} disabled={busy} onChange={(e) => on("private", e.target.checked)} />Only for those who may see contact details (phone, address…)</label>
          )}
        </fieldset>

        {!builtIn && preview && (
          <fieldset className="form-group field-preview"><legend>How it looks on the form</legend>
            {preview.kind === "MEMBERSHIP" ? (
              <p className="ctl-hint">Each club shows with an “Ask to join” button on the student’s page{preview.rules?.needsConfirm === false ? "" : ", and waits in “Waiting for confirmation” until staff confirm"}.</p>
            ) : (
              <>
                <FieldControl field={preview} value={tried} onChange={setTried} />
                <p className={`try-out${result && "error" in result ? " bad" : ""}`} aria-live="polite">
                  {!result ? "" : "error" in result ? result.error : result.kept ? `Kept as: ${result.kept}` : "Try typing something above."}
                </p>
              </>
            )}
          </fieldset>
        )}

        {error && <div className="note bad" role="alert">{error}</div>}
      </form>
    </Modal>
  );
}

/** The answers on offer: write, reorder, give seats (clubs), stop offering one. */
function OptionsEditor({ kind, options, usage, disabled, onChange }: {
  kind: FieldKind; options: OptionForm[]; usage?: FieldUsage; disabled: boolean; onChange: (o: OptionForm[]) => void;
}) {
  const club = kind === "MEMBERSHIP";
  const set = (key: string, part: Partial<OptionForm>) => onChange(options.map((o) => (o.key === key ? { ...o, ...part } : o)));
  const move = (i: number, by: -1 | 1) => { const next = [...options]; const [x] = next.splice(i, 1); next.splice(i + by, 0, x); onChange(next); };
  return (
    <div className="opt-edit">
      <ul>
        {options.map((o, i) => {
          const used = o.id && usage?.perOption?.[o.id];
          const bad = club && seats(o.capacity) === "bad";
          return (
            <li key={o.key} data-off={o.archived || undefined}>
              <input aria-label={`${club ? "Club" : "Answer"} ${i + 1}`} maxLength={FIELD_LIMITS.optionLabel} disabled={disabled || o.archived} value={o.label}
                     placeholder={club ? "Music club" : "Answer"} onChange={(e) => set(o.key, { label: e.target.value })} />
              {club && (
                <input className="seats" inputMode="numeric" aria-label={`Seats in ${o.label || `club ${i + 1}`}`} aria-invalid={bad || undefined} disabled={disabled || o.archived}
                       value={o.capacity} placeholder="Seats" onChange={(e) => set(o.key, { capacity: e.target.value })} />
              )}
              {used ? <span className="muted opt-used">{answers(used, club)}</span> : null}
              <span className="opt-tools">
                <button type="button" className="btn sm ghost" aria-label="Move up" disabled={disabled || i === 0} onClick={() => move(i, -1)}><span className="up"><Icon name="chevron" size={13} /></span></button>
                <button type="button" className="btn sm ghost" aria-label="Move down" disabled={disabled || i === options.length - 1} onClick={() => move(i, 1)}><span className="dn"><Icon name="chevron" size={13} /></span></button>
                {o.id ? (
                  <button type="button" className="btn sm ghost" disabled={disabled} onClick={() => set(o.key, { archived: !o.archived })}>{o.archived ? "Offer again" : "Stop offering"}</button>
                ) : (
                  <button type="button" className="btn sm ghost" disabled={disabled} onClick={() => onChange(options.filter((x) => x.key !== o.key))}>Remove</button>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      <button type="button" className="btn sm" disabled={disabled || options.length >= FIELD_LIMITS.options} onClick={() => onChange([...options, blankOption()])}>
        <Icon name="plus" size={13} /> {club ? "Add a club" : "Add an answer"}
      </button>
      {club && <p className="ctl-hint">Seats is how many can be confirmed. Leave it empty for no limit.</p>}
    </div>
  );
}

/** Carry the answers on offer over to the server after the field itself is saved: add new, rename, seats, stop or restart offering, then the order. */
async function syncOptions(field: StudentField, now: OptionForm[]) {
  const known = new Set(field.options.map((o) => o.id));
  const ids: string[] = [];
  for (const o of now) {
    const label = o.label.trim().replace(/\s+/g, " ");
    const capacity = field.kind === "MEMBERSHIP" ? seats(o.capacity) : null;
    if (capacity === "bad") throw new Error(`Seats for “${label}” must be a whole number, or empty for no limit`);
    if (!o.id) {
      if (!label || o.archived) continue;
      const saved = await addFieldOption(field.id, { label, capacity });
      const made = saved.options.find((x) => !known.has(x.id) && x.label === label);
      if (made) { known.add(made.id); ids.push(made.id); }
      continue;
    }
    ids.push(o.id);
    const was = field.options.find((x) => x.id === o.id);
    if (!was) continue;
    const patch: { label?: string; capacity?: number | null; archived?: boolean } = {};
    if (label && label !== was.label && !o.archived) patch.label = label;
    if (capacity !== was.capacity && !o.archived) patch.capacity = capacity;
    if (o.archived !== was.archived) patch.archived = o.archived;
    if (Object.keys(patch).length) await changeFieldOption(field.id, o.id, patch);
  }
  const before = field.options.map((o) => o.id);
  if (ids.length > 1 && ids.join() !== before.filter((id) => ids.includes(id)).join()) await orderFieldOptions(field.id, ids);
  else if (ids.length > before.length) await orderFieldOptions(field.id, ids);
}
