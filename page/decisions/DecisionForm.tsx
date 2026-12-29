// The answer form of one decision (docs/decisions-design.md section 3, mockup
// docs/mockups/decisions-mockup.html): choice and multi as option rows (image options as tiles)
// with a free-text Other always last, form as labelled fields, text as a text area. An option is
// chosen by clicking its row (owner, 2026-12-21: no radio circles); a second click takes it back.
import { useRef, useState } from "react";
import { Check, Maximize2 } from "lucide-react";
import { Input, Modal, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Switch, Textarea } from "@rightplace/ui";
import { useAppletCtx } from "../compat/appletCtx";
import { useOriginalFile } from "../lib/originalFile";
import { getDecisionImage, type Decision, type DecisionAnswer, type DecisionField, type DecisionOption } from "./decisionsApi";

/** Takes the choice of a select field back: an empty value cannot be an item, and no option id has a colon. */
const NONE = ":none";

export interface Draft {
  optionIds: string[];
  otherOn: boolean;
  other: string;
  values: Record<string, unknown>;
  text: string;
  note: string;
}

export function emptyDraft(d: Decision): Draft {
  const values: Record<string, unknown> = {};
  for (const f of d.fields ?? []) {
    if (f.default !== undefined && f.default !== null) values[f.id] = f.default;
    else if (f.type === "toggle") values[f.id] = false;
  }
  return { optionIds: [], otherOn: false, other: "", values, text: "", note: "" };
}

/** A field's problem in the page, before sending (the backend checks again). */
export function fieldProblem(f: DecisionField, v: unknown): string | null {
  const empty = v === undefined || v === null || (typeof v === "string" && v.trim() === "");
  if (empty) return f.required ? "Required." : null;
  if (f.type === "number" || f.type === "slider") {
    const n = typeof v === "number" ? v : Number(v);
    if (!Number.isFinite(n)) return "Enter a number.";
    if (f.min != null && n < f.min) return f.max != null ? `Between ${f.min} and ${f.max}.` : `At least ${f.min}.`;
    if (f.max != null && n > f.max) return f.min != null ? `Between ${f.min} and ${f.max}.` : `At most ${f.max}.`;
    if (f.step != null) {
      const k = (n - (f.min ?? 0)) / f.step;
      if (Math.abs(k - Math.round(k)) > 1e-9) return `In steps of ${f.step}.`;
    }
  }
  if (f.type === "date" && !/^\d{4}-\d{2}-\d{2}$/.test(String(v))) return "Pick a date.";
  return null;
}

/** The answer to send, or null while the draft cannot be sent. */
export function draftAnswer(d: Decision, draft: Draft): DecisionAnswer | null {
  const note = draft.note.trim();
  // Only the parts that are there: the method's schema takes strings, never null.
  const withNote = <T extends object>(a: T): T & { note?: string } => (note ? { ...a, note } : a);
  if (d.kind === "choice" || d.kind === "multi") {
    const other = draft.otherOn ? draft.other.trim() : "";
    if (draft.otherOn && !other) return null;
    const count = draft.optionIds.length + (other ? 1 : 0);
    const min = d.kind === "choice" ? 1 : d.min ?? 1;
    const max = d.kind === "choice" ? 1 : d.max ?? (d.options?.length ?? 0) + 1;
    if (count < min || count > max) return null;
    return withNote({ optionIds: draft.optionIds, ...(other ? { other } : {}) });
  }
  if (d.kind === "form") {
    const values: Record<string, unknown> = {};
    for (const f of d.fields ?? []) {
      const v = draft.values[f.id];
      if (fieldProblem(f, v)) return null;
      if (v === undefined || v === null || (typeof v === "string" && v.trim() === "")) continue;
      values[f.id] = f.type === "number" || f.type === "slider" ? Number(v) : v;
    }
    return withNote({ values });
  }
  const text = draft.text.trim();
  return text ? withNote({ text }) : null;
}

/** An option's picture: the small one, which every computer has. The button on it shows the original large, which is read, or
 *  fetched from the computer that asked, only then (owner, 2026-12-29). Choosing stays the tile's own click. */
function ImageTile({ decisionId, option: o, index, on, disabled, elsewhere, onPick }: {
  decisionId: string; option: DecisionOption; index: number; on: boolean; disabled?: boolean; elsewhere: boolean; onPick: () => void;
}) {
  const [large, setLarge] = useState(false);
  // One asked with an older Task has no small picture: its original is shown where it is.
  const own = useOriginalFile(o.image, async () => ({ state: "failed", path: null }), !!o.image && !o.picture);
  const shown = o.picture ?? own.url;
  return (
    <div className="comp-task-decision__tile-wrap">
      <button type="button" disabled={disabled} aria-pressed={on} className={`comp-task-decision__tile${on ? " comp-task-decision__tile--on" : ""}`} onClick={onPick}>
        {shown ? <img className="comp-task-decision__img" src={shown} alt={o.label} />
          : <span className="comp-task-decision__img comp-task-decision__img--empty">{own.note && (elsewhere ? "Enlarge to get the picture" : "Picture not found")}</span>}
        <span className="comp-task-decision__tile-label">
          <span className="comp-task-decision__key">{index + 1}</span>{o.label}
          {o.recommended && <span className="comp-task-decision__muted"> · Recommended</span>}
        </span>
        {o.detail && <span className="comp-task-decision__option-detail">{o.detail}</span>}
        {on && <Check size={14} strokeWidth={2.5} className="comp-task-decision__check" aria-hidden />}
      </button>
      {o.image && (shown || elsewhere) && <button type="button" className="comp-task-decision__enlarge" aria-label={`Enlarge ${o.label}`} title="Enlarge" onClick={() => setLarge(true)}><Maximize2 size={14} aria-hidden /></button>}
      {large && (
        <Modal open onClose={() => setLarge(false)} size="xl" aria-label={o.label} className="comp-task-decision-image">
          <Modal.Header>{o.label}</Modal.Header>
          <Modal.Body><LargeImage decisionId={decisionId} option={o} small={shown} /></Modal.Body>
        </Modal>
      )}
    </div>
  );
}

/** The small picture at the size of the original, until that is here. */
function LargeImage({ decisionId, option: o, small }: { decisionId: string; option: DecisionOption; small: string | null }) {
  const ctx = useAppletCtx();
  const { url, note } = useOriginalFile(o.image, () => getDecisionImage(ctx, decisionId, o.id), true);
  const src = url ?? small;
  return (
    <>
      {src && <img className="comp-task-decision__full" src={src} alt={o.label} style={o.width ? { width: o.width } : undefined} />}
      {note && <div className="comp-task-decision__original" role="status">{note}</div>}
    </>
  );
}

export interface DecisionFormProps {
  decision: Decision;
  draft: Draft;
  onDraft: (next: Draft) => void;
  /** The field the backend refused, with its message. */
  invalid?: { field: string; message: string } | null;
  disabled?: boolean;
}

/** How many may be chosen. A single choice, the usual case, says nothing (owner, 2026-12-21: fewer words). */
function chooseHint(d: Decision): string | null {
  if (d.kind === "choice") return null;
  const min = d.min ?? 1;
  const max = d.max ?? Infinity;
  if (min === max) return `Choose ${min}`;
  // No real limit: as many as there are options.
  if (max >= (d.options?.length ?? 0)) return min <= 1 ? "Choose any" : `Choose ${min} or more`;
  return `Choose ${min}–${max}`;
}

/** The draft with an option clicked: chosen, or taken back when it was. */
export function pickOption(kind: Decision["kind"], draft: Draft, id: string): Draft {
  const on = draft.optionIds.includes(id);
  if (kind === "choice") return { ...draft, optionIds: on ? [] : [id], otherOn: false };
  return { ...draft, optionIds: on ? draft.optionIds.filter((x) => x !== id) : [...draft.optionIds, id] };
}

/** The draft with this text in Other: it counts while it is not empty, and replaces a single choice. */
function withOther(kind: Decision["kind"], draft: Draft, other: string): Draft {
  const on = other.trim() !== "";
  return { ...draft, other, otherOn: on, ...(kind === "choice" && on ? { optionIds: [] } : {}) };
}

export function DecisionForm({ decision: d, draft, onDraft, invalid, disabled }: DecisionFormProps) {
  const otherInput = useRef<HTMLInputElement>(null);
  const set = (patch: Partial<Draft>) => onDraft({ ...draft, ...patch });
  if (d.kind === "choice" || d.kind === "multi") {
    const multi = d.kind === "multi";
    const options = d.options ?? [];
    const pick = (id: string) => onDraft(pickOption(d.kind, draft, id));
    const hint = chooseHint(d);
    const tooMany = multi && draft.optionIds.length + (draft.otherOn ? 1 : 0) > (d.max ?? Infinity);
    const images = options.some((o) => o.image);
    const mark = (on: boolean) => on && <Check size={14} strokeWidth={2.5} className="comp-task-decision__check" aria-hidden />;
    return (
      <div className="comp-task-decision__form" role={multi ? "group" : "radiogroup"} aria-label={d.question}>
        {hint && <div className={`comp-task-decision__hint${tooMany ? " comp-task-decision__error" : ""}`}>{hint}</div>}
        {images ? (
          <div className="comp-task-decision__tiles">
            {options.map((o, i) => (
              <ImageTile key={o.id} decisionId={d.id} option={o} index={i} on={draft.optionIds.includes(o.id)} disabled={disabled}
                elsewhere={d.askedHere === false} onPick={() => pick(o.id)} />
            ))}
          </div>
        ) : options.map((o, i) => {
          const on = draft.optionIds.includes(o.id);
          return (
            <button key={o.id} type="button" disabled={disabled} role={multi ? "checkbox" : "radio"} aria-checked={on}
              className={`comp-task-decision__option${on ? " comp-task-decision__option--on" : ""}`} onClick={() => pick(o.id)}>
              <span className="comp-task-decision__option-label">
                <span className="comp-task-decision__key">{i + 1}</span>{o.label}
                {o.recommended && <span className="comp-task-decision__muted"> · Recommended</span>}
              </span>
              {o.detail && <span className="comp-task-decision__option-detail">{o.detail}</span>}
              {mark(on)}
            </button>
          );
        })}
        {/* Other: the whole row is its text field. */}
        <div className={`comp-task-decision__option comp-task-decision__option--other${draft.otherOn ? " comp-task-decision__option--on" : ""}`}
          onClick={() => otherInput.current?.focus()}>
          <span className="comp-task-decision__key">{options.length + 1}</span>
          <Input
            ref={otherInput}
            className="comp-task-decision__other"
            data-decision-other=""
            aria-label="Other: your own answer"
            disabled={disabled}
            value={draft.other}
            placeholder="Other"
            onFocus={() => { if (draft.other.trim() && !draft.otherOn) onDraft(withOther(d.kind, draft, draft.other)); }}
            onChange={(e) => onDraft(withOther(d.kind, draft, e.target.value))}
          />
          {mark(draft.otherOn)}
        </div>
        {invalid && <div className="comp-task-decision__error">{invalid.message}</div>}
      </div>
    );
  }
  if (d.kind === "form") {
    return (
      <div className="comp-task-decision__form">
        {(d.fields ?? []).map((f) => {
          const v = draft.values[f.id];
          const touched = v !== undefined && v !== "" && v !== null;
          const problem = (touched || invalid?.field === f.id) ? fieldProblem(f, v) ?? (invalid?.field === f.id ? invalid.message : null) : null;
          const setValue = (value: unknown) => set({ values: { ...draft.values, [f.id]: value } });
          const id = `decision-${d.id}-${f.id}`;
          return (
            <div key={f.id} className={`comp-task-decision__field${problem ? " comp-task-decision__field--error" : ""}`}>
              {f.type !== "toggle" && (
                <label className="comp-task-decision__label" htmlFor={id}>
                  {f.label}{f.required && <span className="comp-task-decision__muted"> *</span>}
                  {f.type === "slider" && <span className="comp-task-decision__muted"> {String(v ?? f.min ?? "")}{f.unit ? ` ${f.unit}` : ""}</span>}
                </label>
              )}
              {f.type === "text" && <Input id={id} disabled={disabled} value={String(v ?? "")} placeholder={f.placeholder} onChange={(e) => setValue(e.target.value)} />}
              {f.type === "longtext" && <Textarea id={id} disabled={disabled} value={String(v ?? "")} placeholder={f.placeholder} onChange={(e) => setValue(e.target.value)} />}
              {f.type === "number" && (
                <div className="comp-task-decision__number">
                  <Input id={id} type="number" disabled={disabled} value={v === undefined || v === null ? "" : String(v)}
                    min={f.min ?? undefined} max={f.max ?? undefined} step={f.step ?? undefined}
                    onChange={(e) => setValue(e.target.value === "" ? undefined : Number(e.target.value))} />
                  {f.unit && <span className="comp-task-decision__muted">{f.unit}</span>}
                </div>
              )}
              {f.type === "slider" && (
                <input id={id} type="range" className="comp-task-decision__slider" disabled={disabled}
                  min={f.min ?? 0} max={f.max ?? 100} step={f.step ?? 1} value={Number(v ?? f.min ?? 0)}
                  onChange={(e) => setValue(Number(e.target.value))} />
              )}
              {f.type === "date" && <Input id={id} type="date" disabled={disabled} value={String(v ?? "")} onChange={(e) => setValue(e.target.value || undefined)} />}
              {f.type === "toggle" && (
                <label className="comp-task-decision__toggle" htmlFor={id}>
                  <Switch id={id} disabled={disabled} checked={v === true} onCheckedChange={(on: boolean) => setValue(on)} />
                  {f.label}
                </label>
              )}
              {f.type === "select" && (
                <Select value={String(v ?? "")} disabled={disabled} onValueChange={(id) => setValue(id === NONE ? undefined : id)}>
                  <SelectTrigger id={id} className="comp-task-decision__select"><SelectValue placeholder="Choose…" /></SelectTrigger>
                  <SelectContent onKeyDown={(event) => event.stopPropagation()}>
                    {!f.required && v !== undefined && v !== null && v !== "" && <SelectItem value={NONE}>No answer</SelectItem>}
                    {(f.options ?? []).map((o) => <SelectItem key={o.id} value={o.id}>{o.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              )}
              {f.help && <span className="comp-task-decision__help">{f.help}</span>}
              {problem && <span className="comp-task-decision__error">{problem}</span>}
            </div>
          );
        })}
      </div>
    );
  }
  return (
    <div className="comp-task-decision__form">
      <Textarea className="comp-task-decision__text" disabled={disabled} value={draft.text} placeholder={d.placeholder ?? "Your answer"} onChange={(e) => set({ text: e.target.value })} />
      {invalid && <div className="comp-task-decision__error">{invalid.message}</div>}
    </div>
  );
}
