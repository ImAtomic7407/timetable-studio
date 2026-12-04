import { useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "../../store/store";
import { DEFAULT_RULES, ruleIsSpecial } from "../../domain/rules";
import { WEIGHT_BANDS, weightBand, type Rule } from "../../domain/types";
import { getRulePort, isBackendDomain } from "../../data/domains/registry";
import { PageName } from "../../shell/PageName";

/**
 * Plain names for the numbers a rule carries, so nobody has to work out what
 * "spread" was supposed to mean. Anything unlisted falls back to its raw key.
 */
const PARAMS: Record<string, { label: string; hint: string; min: number; max: number }> = {
  "teacher-daily-load.max": {
    label: "Periods in a day", min: 1, max: 10,
    hint: "The most periods a teacher may teach in one day. A teacher with their own, lower limit keeps theirs." },
  "teacher-weekly-load.max": {
    label: "Periods in a week", min: 4, max: 40,
    hint: "The most periods a teacher may teach in one week. Used only for teachers with no limit of their own." },
  "teacher-breaks.max": {
    label: "Back to back", min: 1, max: 8,
    hint: "The most periods a teacher may teach one after another before they get a break." },
  "teacher-day-balance.spread": {
    label: "Allowed day gap", min: 0, max: 10,
    hint: "The most extra periods a teacher's busiest day may hold over their quietest day." },
  "teacher-load-fairness.spread": {
    label: "Allowed gap", min: 1, max: 15,
    hint: "The most periods a teacher may teach above the average for all teachers." },
  "free-period-fairness.spread": {
    label: "Allowed gap", min: 1, max: 12,
    hint: "The most free periods a class may have above or below the average for its year." },
  "free-period-placement.lunchAfter": {
    label: "Lunch follows period", min: 1, max: 8,
    hint: "Lunch comes after this period. A free period here or in the next one counts as part of the break." },
};

/** Rank as a class name. The thresholds live in WEIGHT_BANDS, not here. */
const tone = (w: number) => weightBand(w).tone;

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** Heaviest first, then alphabetical so the order is the same on every machine. */
const rankIds = (rules: Rule[]) =>
  [...rules].sort((a, b) => b.weight - a.weight || a.name.localeCompare(b.name)).map((r) => r.id);

export function RulesPage() {
  const { snap } = useStore();
  if (!snap) return null;
  return <RuleBook key={snap.rules.length} />;
}

function RuleBook() {
  const {
    snap, violations, saveEntity, permitted, setRoute, allowedRoutes, setupEditable, activeTimetable,
    effectiveUser, toast,
  } = useStore();
  const rules = snap!.rules;
  const mayEdit = permitted("rules.manage");
  // The page edits the open timetable's own rules, which are sealed once it leaves draft.
  const canEdit = mayEdit && setupEditable;
  // The college's rule book lives on the server; only the dev decides what new drafts start from.
  const canSetDefaults = effectiveUser?.role === "dev" && isBackendDomain("rules");
  const [savingDefaults, setSavingDefaults] = useState(false);

  const saveDefaults = async () => {
    setSavingDefaults(true);
    try {
      const port = getRulePort();
      for (const r of rules) await port.update(r.id, { weight: r.weight, params: r.params, note: r.note, special: ruleIsSpecial(r) });
      toast("New drafts will start from these rules", "ok");
    } catch (err) {
      toast(`Could not save the defaults — ${err instanceof Error ? err.message : String(err)}`, "bad");
    } finally {
      setSavingDefaults(false);
    }
  };
  const canOpenConflicts = allowedRoutes.includes("conflicts");

  /**
   * The order is frozen the moment the page opens, and only a deliberate
   * re-sort disturbs it.
   *
   * Sorting live looked tidier and was unusable: nudging a slider down four
   * steps moved the row into another band, React tore it out of one section and
   * rebuilt it in another, the keyboard lost the slider mid-press, and the row
   * you were reading vanished up the page. A rule book you are editing has to
   * hold still.
   */
  const [order, setOrder] = useState<string[]>(() => rankIds(rules));

  const byId = useMemo(() => new Map(rules.map((r) => [r.id, r])), [rules]);
  const shown = useMemo(() => {
    const listed = order.map((id) => byId.get(id)).filter((r): r is Rule => !!r);
    const extra = rules.filter((r) => !order.includes(r.id));
    return [...listed, ...extra];
  }, [order, byId, rules]);

  // What the frozen order believes about each rule, so a row that has since
  // moved can say so instead of quietly sitting under the wrong heading.
  const frozenBand = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of shown) m.set(r.id, weightBand(r.weight).label);
    return m;
    // Deliberately frozen alongside `order`: recomputing on every weight change
    // would defeat the whole point of holding the page still.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order]);

  const stale = shown.some((r) => frozenBand.get(r.id) !== weightBand(r.weight).label)
    || order.join("|") !== rankIds(rules).join("|");

  const breaking = (id: string) => violations.filter((v) => v.ruleId === id).length;
  const patch = (r: Rule, p: Partial<Rule>) =>
    saveEntity("rules", rules.map((x) => (x.id === r.id ? { ...x, ...p } : x)),
      "rules.update", `Changed “${r.name}”`);

  const groups = WEIGHT_BANDS
    .map((band) => ({
      band,
      rules: shown.filter((r) => (frozenBand.get(r.id) ?? weightBand(r.weight).label) === band.label),
    }))
    .filter((g) => g.rules.length);

  return (
    <div className="page scroll">
      <div className="page-head">
        <div>
          <PageName route="rules" />
          <p className="lede"><strong>100 means never broken.</strong></p>
        </div>
        <div className="page-head-tools" style={{ display: "flex", gap: 8, alignItems: "center" }}>
          {canSetDefaults && (
            <button className="btn sm" disabled={savingDefaults} onClick={saveDefaults}>
              {savingDefaults ? "Saving…" : "Make these the default for new drafts"}
            </button>
          )}
          {canEdit && (
            <button className="btn sm ghost" onClick={() => saveEntity("rules", DEFAULT_RULES, "rules.reset", "Reset rules to institutional defaults")}>
              Reset to defaults
            </button>
          )}
          {canEdit && stale && (
            <button className="btn sm" onClick={() => setOrder(rankIds(rules))}>
              Put back in order
            </button>
          )}
        </div>
      </div>

      {mayEdit && !setupEditable && activeTimetable && (
        <p className="sealed">This timetable's rules are sealed — open a draft to change them.</p>
      )}

      {groups.map(({ band, rules: rows }) => (
        <section key={band.label} className="rule-band-group">
          <div className="section-head">
            <h2>{band.label}</h2>
          </div>
          <div className={`rule-ledger ${band.tone}`}>
            {rows.map((r) => (
              <RuleRow key={r.id} rule={r} canEdit={canEdit} breaking={breaking(r.id)}
                       movedTo={weightBand(r.weight).label === band.label ? null : weightBand(r.weight).label}
                       onOpenConflicts={canOpenConflicts ? () => setRoute("conflicts") : null}
                       onPatch={(p) => patch(r, p)} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function RuleRow({ rule, canEdit, breaking, movedTo, onOpenConflicts, onPatch }: {
  rule: Rule; canEdit: boolean; breaking: number; movedTo: string | null;
  onOpenConflicts: (() => void) | null;
  onPatch: (p: Partial<Rule>) => void;
}) {
  // The slider stays live under the finger; the save lands when it comes off, so
  // one drag leaves one line in the audit log rather than forty.
  const [weight, setWeight] = useState(rule.weight);
  const [note, setNote] = useState(rule.note ?? "");
  const [editing, setEditing] = useState(false);
  // The weight this rule held before the last change here, so one wrong nudge
  // costs a click rather than a trip through the audit log.
  const [wasBefore, setWasBefore] = useState<number | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  useEffect(() => setWeight(rule.weight), [rule.weight]);
  useEffect(() => setNote(rule.note ?? ""), [rule.note]);
  useEffect(() => { if (editing) box.current?.focus(); }, [editing]);

  const t = tone(weight);
  const params = Object.keys(rule.params);
  const special = ruleIsSpecial(rule);
  const commitWeight = () => {
    if (weight === rule.weight) return;
    setWasBefore(rule.weight);
    onPatch({ weight });
  };
  const undoWeight = () => {
    if (wasBefore === null) return;
    setWeight(wasBefore);
    onPatch({ weight: wasBefore });
    setWasBefore(null);
  };
  const commitNote = () => {
    if (note !== (rule.note ?? "")) onPatch({ note });
    setEditing(false);
  };

  return (
    <article className={`rule-row ${t}${canEdit ? "" : " reading"}`}
             style={{ ["--fill" as string]: `${weight}%` }}>
      <div className="rule-head">
        <h3>{rule.name}</h3>
        {movedTo && <span className="rule-moved">now {movedTo.toLowerCase()}</span>}
        {/* Special: wherever this rule is broken, the break is shown in its own colour. */}
        {canEdit ? (
          <button className={`rule-special${special ? " on" : ""}`} aria-pressed={special}
                  title={special ? "Breaks of this rule stand out in their own colour. Click to stop." : "Make breaks of this rule stand out in their own colour"}
                  onClick={() => onPatch({ special: !special })}>
            {special ? "Special rule" : "Mark special"}
          </button>
        ) : special && <span className="rule-special on">Special rule</span>}
        {canEdit && !editing && !note.trim() && (
          <button className="rule-add-note" onClick={() => setEditing(true)}>Add a note</button>
        )}
      </div>

      <p className="rule-why">{rule.description}</p>

      <div className="rule-weight">
        <output className="rule-figure">{weight}</output>

        {canEdit ? (
          <>
            <input className={`weight ${t}`} type="range" min={0} max={100} step={1}
                   value={weight} aria-label={`Weight for ${rule.name}`}
                   aria-valuetext={`${weight} out of 100, ${weightBand(weight).label}`}
                   onChange={(e) => setWeight(Number(e.target.value))}
                   onPointerUp={commitWeight} onKeyUp={commitWeight} onBlur={commitWeight} />
            {wasBefore !== null && wasBefore !== weight && (
              <button className="rule-undo" onClick={undoWeight}>
                was {wasBefore} · undo
              </button>
            )}
          </>
        ) : (
          /* Nothing here can be changed from this account, so nothing here
             pretends to be a control. The bar is the reading, not a slider. */
          <div className="weight-read" role="img"
               aria-label={`${weight} out of 100 — ${weightBand(weight).label}`}>
            <span className="weight-read-bar" />
            <span className="weight-read-band">{weightBand(weight).label}</span>
          </div>
        )}

        {breaking > 0 && (
          onOpenConflicts
            ? <button className="rule-breaking link" onClick={onOpenConflicts}>{breaking} breaking</button>
            : <span className="rule-breaking">{breaking} breaking</span>
        )}
      </div>

      {params.length > 0 && (
        <div className="rule-tools">
          {params.map((k) => (
            <ParamField key={k} meta={PARAMS[`${rule.id}.${k}`]} name={k} value={rule.params[k]}
                        canEdit={canEdit}
                        onCommit={(n) => onPatch({ params: { ...rule.params, [k]: n } })} />
          ))}
        </div>
      )}

      {note.trim() && !editing && (
        <div className="rule-memo">
          <p>{note}</p>
          {canEdit && (
            <button className="btn sm ghost" onClick={() => setEditing(true)}>Edit</button>
          )}
        </div>
      )}

      {editing && (
        <div className="rule-memo editing">
          <textarea ref={box} className="input" rows={3} value={note}
                    aria-label={`Note on “${rule.name}”`}
                    placeholder="Why this sits where it sits, what to come back to, who asked for it. Kept with the rule — the checker never reads it."
                    onChange={(e) => setNote(e.target.value)}
                    onBlur={commitNote}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") { setNote(rule.note ?? ""); setEditing(false); }
                      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) commitNote();
                    }} />
          <span className="rule-memo-hint">Saved when you click away · Esc to discard</span>
        </div>
      )}
    </article>
  );
}

/**
 * One of the numbers a rule carries. It saves when you leave the box or press
 * Enter — not on every keystroke, which used to write a half-typed number and
 * then an empty one the moment you cleared the field to retype it.
 */
function ParamField({ meta, name, value, canEdit, onCommit }: {
  meta?: { label: string; hint: string; min: number; max: number };
  name: string; value: number; canEdit: boolean; onCommit: (n: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);

  const lo = meta?.min ?? 1;
  const hi = meta?.max ?? 40;
  const label = meta?.label ?? name;

  const commit = () => {
    const n = Number(draft);
    if (draft.trim() === "" || Number.isNaN(n)) { setDraft(String(value)); return; }
    const kept = clamp(Math.round(n), lo, hi);
    setDraft(String(kept));
    if (kept !== value) onCommit(kept);
  };

  if (!canEdit) {
    return (
      <div className="rule-param" title={meta?.hint}>
        <span>{label}</span>
        <b className="rule-param-read">{value}</b>
      </div>
    );
  }

  return (
    <label className="rule-param" title={meta?.hint}>
      <span>{label}</span>
      <input className="input mono" type="number" inputMode="numeric"
             aria-label={`${label} — ${meta?.hint ?? ""} Between ${lo} and ${hi}.`}
             min={lo} max={hi} value={draft}
             onChange={(e) => setDraft(e.target.value)}
             onBlur={commit}
             onKeyDown={(e) => {
               if (e.key === "Enter") { e.preventDefault(); commit(); }
               if (e.key === "Escape") setDraft(String(value));
             }} />
    </label>
  );
}
