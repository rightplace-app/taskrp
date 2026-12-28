// What goes into a folder of messages by itself (docs/messages-design.md section 13), as the filters of an email program.
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { X } from "lucide-react";
import { Button, Checkbox, Modal } from "@rightplace/ui";
import type { Label } from "../compat/stageAtoms";
import { agentName, personName, usePeople } from "../lib/people";
import { ActorIcon } from "./ActorIcon";
import { applyFilter, call, partyKey, refusal, saveFilter, useContacts, type FolderFilter, type Folder, type Party, type PartyMatch } from "./messagesApi";
import "./folder-filter.css";

const EVERYONE: Party = { kind: "everyone", name: "Everyone on this board" };
const EMPTY: FolderFilter = { from: [], to: [], labels: [], subject: [], body: [], skipInbox: true };
/** The matching threads are counted when the filter has not changed for this long. */
const COUNT_MS = 400;

/** As the backend takes it. */
const TEXT_MAX = 200;

/** One value of a field, or one that can be chosen. */
interface Entry<T> { key: string; name: string; value: T; party?: Party; color?: string }

const textEntry = (text: string): Entry<string> => ({ key: text.toLowerCase(), name: text, value: text });

/** Values as chips, and a field that adds one: what is typed, or one of `choices`. */
function Field<T>({ label, hint, entries, choices, typed, onChange }: {
  label: string; hint: string; entries: readonly Entry<T>[]; choices?: readonly Entry<T>[];
  /** What typed words become; without it only a choice can be taken. */
  typed?(text: string): Entry<T>;
  onChange(values: T[]): void;
}) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const words = text.trim();
  const chosen = new Set(entries.map((entry) => entry.key));
  const found = (choices ?? []).filter((entry) => !chosen.has(entry.key) && entry.name.toLowerCase().includes(words.toLowerCase()));
  const own = typed && words ? typed(words) : null;
  const list = [...(own && choices ? [{ ...own, name: `Name contains “${words}”` }] : []), ...found];
  const add = (entry: Entry<T> | null | undefined) => {
    if (entry && !chosen.has(entry.key)) onChange([...entries.map((e) => e.value), entry.value]);
    setText("");
    setAt(0);
    setOpen(false);
  };
  const shown = open && list.length > 0;
  useEffect(() => { if (shown) document.getElementById(`${id}-${at}`)?.scrollIntoView?.({ block: "nearest" }); }, [id, at, shown]);
  const onKey = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" && (words || shown)) add(shown ? list[at] : own);
    else if (event.key === "Backspace" && !text && entries.length > 0) onChange(entries.slice(0, -1).map((e) => e.value));
    else if (event.key === "Escape" && shown) setOpen(false);
    else if (choices && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      setOpen(true);
      setAt((now) => (shown ? Math.max(0, Math.min(list.length - 1, now + (event.key === "ArrowDown" ? 1 : -1))) : 0));
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };
  return (
    <div className="comp-task-folder-filter__row">
      <label className="comp-task-folder-filter__label" htmlFor={id}>{label}</label>
      <div className="comp-task-folder-filter__field" onClick={(event) => { if (event.target === event.currentTarget) field.current?.focus(); }}>
        {entries.map((entry) => (
          <span key={entry.key} className="comp-task-folder-filter__chip">
            {entry.party && <ActorIcon actor={entry.party} size={16} />}
            {entry.color && <i className="comp-task-folder-filter__dot" style={{ background: entry.color }} />}
            <span className="comp-task-folder-filter__chip-name">{entry.name}</span>
            <button type="button" className="comp-task-folder-filter__chip-remove" aria-label={`Remove ${entry.name}`} onClick={() => onChange(entries.filter((e) => e !== entry).map((e) => e.value))}><X size={12} aria-hidden /></button>
          </span>
        ))}
        <input ref={field} id={id} className="comp-task-folder-filter__input" value={text} placeholder={entries.length === 0 ? hint : "or…"}
          {...(choices ? { role: "combobox", "aria-expanded": shown, "aria-controls": `${id}-list`, "aria-activedescendant": shown ? `${id}-${at}` : undefined } : {})}
          autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} maxLength={TEXT_MAX}
          // Not opened by the focus alone: the window starts in the first line, and its list would cover the others.
          onFocus={() => setAt(0)} onClick={() => setOpen(true)}
          onBlur={(event) => {
            // Only the whole window lost the focus: the person comes back to what they were typing.
            if (document.activeElement === event.currentTarget) return;
            // What was typed counts without Enter too. Words that name no choice stay, and Save says so.
            const meant = own ?? found.find((entry) => entry.name.toLowerCase() === words.toLowerCase());
            if (meant) add(meant);
            setOpen(false);
          }}
          onChange={(event) => { setText(event.target.value); setAt(0); setOpen(true); }} onKeyDown={onKey} />
      </div>
      {shown && (
        <div id={`${id}-list`} className="comp-task-folder-filter__choices" role="listbox" aria-label={label} onMouseDown={(event) => event.preventDefault()}>
          {list.map((entry, index) => (
            <button type="button" key={entry.key} id={`${id}-${index}`} role="option" tabIndex={-1} aria-selected={index === at}
              className={`comp-task-folder-filter__choice${index === at ? " comp-task-folder-filter__choice--at" : ""}`} onMouseMove={() => setAt(index)} onClick={() => add(entry)}>
              {entry.party && <ActorIcon actor={entry.party} size={16} />}
              {entry.color && <i className="comp-task-folder-filter__dot" style={{ background: entry.color }} />}
              <span className="comp-task-folder-filter__chip-name">{entry.name}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const Box = ({ checked, onChange, children }: { checked: boolean; onChange(on: boolean): void; children: ReactNode }) => (
  <label className="comp-task-folder-filter__box"><Checkbox checked={checked} onCheckedChange={(on) => onChange(on === true)} /><span>{children}</span></label>
);

export const isEmpty = (filter: FolderFilter) => [filter.from, filter.to, filter.labels, filter.subject, filter.body].every((values) => !values?.length);

export function FolderFilterModal({ ctx, resourceId, folder, onSaved, onClose }: { ctx: unknown; resourceId: string | null | undefined; folder: Folder; onSaved(): void; onClose(): void }) {
  const [filter, setFilter] = useState<FolderFilter>({ ...EMPTY, ...folder.filter });
  const [also, setAlso] = useState(false);
  /** null: being counted; undefined: cannot be. */
  const [count, setCount] = useState<number | null | undefined>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [labels, setLabels] = useState<Label[] | null>(null);
  useEffect(() => { call<Label[]>(ctx, "listLabels", {}).then(setLabels, () => {}); }, [ctx]);
  const contacts = useContacts(ctx, resourceId);
  const all = usePeople();
  const empty = isEmpty(filter);
  const latest = useRef(filter);
  latest.current = filter;
  const form = useRef<HTMLFormElement>(null);
  const shown = useRef(true);
  useEffect(() => { shown.current = true; return () => { shown.current = false; }; }, []);
  /** Takes over what is still being typed. A press on a button does not do it by itself (`stay`): the window would change
   *  its height under the pointer, and the click would be lost. */
  const leave = () => flushSync(() => (document.activeElement as HTMLElement | null)?.blur());
  const stay = (event: MouseEvent) => event.preventDefault();
  const submit = () => {
    leave();
    const left = [...form.current?.querySelectorAll<HTMLInputElement>("input.comp-task-folder-filter__input") ?? []].map((input) => input.value.trim()).find(Boolean);
    if (left) setError(`There is no label “${left}”.`);
    else if (isEmpty(latest.current)) setError("Fill in at least one line.");
    else void save(latest.current);
  };

  const parties = useMemo<Entry<PartyMatch>[]>(() => {
    const me: Party[] = all.me ? [{ kind: "user", accountId: all.me, name: all.people.find((person) => person.me)?.name }] : [];
    return [...me, ...contacts.people, ...contacts.agents].map((contact) => {
      const { kind, name, accountId, agent } = contact;
      return entryOf({ party: { kind, name, ...(kind === "user" ? { accountId } : { agent }) } });
    });
  }, [contacts.people, contacts.agents, all]);
  function entryOf(match: PartyMatch): Entry<PartyMatch> {
    if ("text" in match) return { key: `text:${match.text.toLowerCase()}`, name: `“${match.text}”`, value: match };
    const { party } = match;
    return { key: partyKey(party), name: party.kind === "user" ? personName(all, party) : party.kind === "everyone" ? EVERYONE.name! : agentName(all, party) || "An agent", value: match, party };
  }
  const labelEntry = (id: string): Entry<string> => {
    const label = labels?.find((one) => one.id === id);
    return { key: id, name: label?.name ?? (labels ? "Deleted label" : "…"), value: id, color: label?.color };
  };
  const put = (change: Partial<FolderFilter>) => { setFilter((now) => ({ ...now, ...change })); setError(null); };
  const typedParty = (text: string) => entryOf({ text });

  /** Counted only while it is asked for: how many threads the box is about. */
  useEffect(() => {
    setCount(null);
    if (!also || empty) return;
    let live = true;
    const timer = setTimeout(() => {
      applyFilter(ctx, folder.id, { filter, count: true, isLive: () => live }).then((n) => { if (live) setCount(n); }, () => { if (live) setCount(undefined); });
    }, COUNT_MS);
    return () => { live = false; clearTimeout(timer); };
  }, [also, empty, filter, ctx, folder.id]);

  const save = async (next: FolderFilter | null) => {
    if (saving) return;
    setSaving(true);
    setError(null);
    let stored = false;
    try {
      await saveFilter(ctx, folder.id, next);
      stored = true;
      if (next && also) await applyFilter(ctx, folder.id, {});
      onSaved();
      // Closed meanwhile, it must not close the window that is open now.
      if (shown.current) onClose();
    } catch (cause) {
      if (stored) onSaved();
      setError(refusal(cause, stored ? "The filter is saved, but not all messages that are here already were filed. Save again to go on." : "The filter could not be saved."));
      setSaving(false);
    }
  };

  return (
    <Modal open onClose={onClose} maxWidth={520} aria-label={`Filter of ${folder.name}`}>
      <form ref={form} className="comp-task-folder-filter" onSubmit={(event) => { event.preventDefault(); submit(); }}>
        <Modal.Header>Filter of “{folder.name}”</Modal.Header>
        <Modal.Body>
          <p className="comp-task-folder-filter__hint">A message that fits every filled line goes into this folder with its whole thread. Several entries in one line: one of them is enough.</p>
          <Field label="From" hint="A person, an agent, or part of a name" entries={(filter.from ?? []).map(entryOf)} choices={parties} typed={typedParty} onChange={(from) => put({ from })} />
          <Field label="To" hint="A person, an agent, or part of a name" entries={(filter.to ?? []).map(entryOf)} choices={[...parties, entryOf({ party: EVERYONE })]} typed={typedParty} onChange={(to) => put({ to })} />
          <Field label="Label" hint="Choose a label" entries={(filter.labels ?? []).map(labelEntry)} choices={(labels ?? []).map((label) => labelEntry(label.id))} onChange={(ids) => put({ labels: ids })} />
          <Field label="Title" hint="Words in the title" entries={(filter.subject ?? []).map(textEntry)} typed={textEntry} onChange={(subject) => put({ subject })} />
          <Field label="Message" hint="Words in the message" entries={(filter.body ?? []).map(textEntry)} typed={textEntry} onChange={(body) => put({ body })} />
          <div className="comp-task-folder-filter__boxes" onMouseDown={stay}>
            {!folder.shared && <>
            <Box checked={filter.skipInbox !== false} onChange={(skipInbox) => { leave(); put({ skipInbox }); }}>Take them out of the inbox</Box>
            <Box checked={filter.important === true} onChange={(on) => { leave(); put({ important: on ? true : undefined }); }}>Mark them as important</Box>
            <Box checked={filter.important === false} onChange={(on) => { leave(); put({ important: on ? false : undefined }); }}>Never mark them as important</Box>
            </>}
            <Box checked={also} onChange={(on) => { leave(); setAlso(on); }}>Also apply to messages that are here already{also && !empty && count !== undefined && <span className="comp-task-folder-filter__count" role="status">{count === null ? "Counting…" : count === 1 ? "1 thread" : `${count} threads`}</span>}</Box>
          </div>
          {folder.shared ? <p className="comp-task-folder-filter__hint">This folder is for everyone on this board: they can read what the filter puts there. It takes only conversations that you take part in, and leaves everyone’s inbox as it is.</p> : all.shared && <p className="comp-task-folder-filter__hint">The filter works for you only. It is stored with the board, so others on it could read it.</p>}
          {error && <div className="comp-task-folder-filter__error" role="alert">{error}</div>}
        </Modal.Body>
        <Modal.Footer onMouseDown={stay}>
          {folder.filter && <Button type="button" variant="outline" size="lg" className="flex-1" disabled={saving} onClick={() => void save(null)}>Remove filter</Button>}
          <Button type="button" variant="outline" size="lg" className="flex-1" onClick={onClose}>Cancel</Button>
          {/* Not off while nothing is filled in: words that are still in a line count. */}
          <Button type="submit" size="lg" className="flex-1" disabled={saving}>{saving ? "Saving…" : "Save"}</Button>
        </Modal.Footer>
      </form>
    </Modal>
  );
}
