// The To line of a message: whom it goes to as chips, and a field that finds agents and people of the board.
import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { X } from "lucide-react";
import { agentName, personName, usePeople } from "../lib/people";
import { ActorIcon } from "./ActorIcon";
import { partyKey, type Contact, type Contacts, type Party } from "./messagesApi";
import { REACH } from "./messageText";
import "../pages/stages/task-skeleton.css";

const EVERYONE: Contact = { kind: "everyone", name: "Everyone on this board" };
/** With less room than this over the row of buttons, the list keeps its own height. */
const LIST_MIN_PX = 120;

const ContactsSkeleton = () => (
  <div role="status" aria-label="Loading agents">
    <div className="comp-task-messages__contacts-title">Agents</div>
    {["46%", "62%", "38%", "54%"].map((width) => (
      <div key={width} className="comp-task-messages__contact" aria-hidden="true"><span className="comp-task-skeleton__dot" /><span className="comp-task-skeleton__bar" style={{ width }} /></div>
    ))}
  </div>
);

export interface ContactPickerProps {
  to: readonly Party[];
  contacts: Contacts & { /** Not known yet. */ loading?: boolean };
  onChange(to: Party[]): void;
  /** The field is opened: how the agents can be reached is read again. */
  onOpen(): void;
  /** Enter in the empty field: the person has named everybody. */
  onDone?(): void;
  autoFocus?: boolean;
}

export function ContactPicker({ to, contacts, onChange, onOpen, onDone, autoFocus }: ContactPickerProps) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  // The list ends over the row with Close and Send: a press aimed at one of them added a recipient (seen 2026-12-24).
  const list = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = open ? list.current : null;
    const row = el?.closest(".comp-task-messages__composer")?.querySelector(".comp-task-messages__send");
    setRoom(el && row ? Math.floor(row.getBoundingClientRect().top - el.getBoundingClientRect().top) - 4 : null);
  }, [open, to.length]);
  const all = usePeople();
  const name = (party: Party) => party.kind === "user" ? personName(all, party) : party.kind === "agent" ? agentName(all, party) || "An agent" : party.name ?? "Everyone";
  const listId = useId();
  const chosen = useMemo(() => new Set(to.map(partyKey)), [to]);
  /** Where each stood when the list opened: a newer read changes what the lines say, not where they are, or a click would hit another one. */
  const places = useRef(new Map<string, number>());
  if (!open) places.current.clear();
  const groups = useMemo(() => {
    if (open) contacts.agents.forEach((agent) => { const key = partyKey(agent); if (!places.current.has(key)) places.current.set(key, places.current.size); });
    const placed = (agents: readonly Contact[]) => [...agents].sort((a, b) => (places.current.get(partyKey(a)) ?? 0) - (places.current.get(partyKey(b)) ?? 0));
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    const fits = (contact: Contact) => !chosen.has(partyKey(contact)) && words.every((word) => name(contact).toLowerCase().includes(word));
    return [
      { title: "Agents", items: placed(contacts.agents).filter(fits) },
      { title: "People", items: [...contacts.people, EVERYONE].filter(fits) },
    ].filter((group) => group.items.length > 0);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `name` follows `all`
  }, [contacts, chosen, text, all, open]);
  const flat = groups.flatMap((group) => group.items);
  const add = (contact: Contact) => {
    const { reach: _reach, ...party } = contact;
    onChange([...to, party]);
    setText("");
    setAt(0);
    // Closed, or it would stand over the title; typing opens it for another one.
    setOpen(false);
    field.current?.focus();
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Backspace" && !text && to.length > 0) onChange(to.slice(0, -1));
    else if (event.key === "Escape" && open) setOpen(false);
    else if (event.key === "Enter" && open && flat[at] && !event.metaKey && !event.ctrlKey) add(flat[at]);
    else if (event.key === "Enter" && !open && !text && to.length > 0 && onDone && !event.metaKey && !event.ctrlKey) onDone();
    else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      setOpen(true);
      setAt((now) => Math.max(0, Math.min(flat.length - 1, now + (event.key === "ArrowDown" ? 1 : -1))));
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };
  return (
    <div className="comp-task-messages__to">
      <span className="comp-task-messages__to-label">To</span>
      {to.map((party) => (
        <span key={partyKey(party)} className="comp-task-messages__chip">
          <ActorIcon actor={party} size={16} />{name(party)}
          <button type="button" className="comp-task-messages__chip-remove" aria-label={`Remove ${name(party)}`} onClick={() => onChange(to.filter((other) => other !== party))}><X size={12} aria-hidden /></button>
        </span>
      ))}
      <input ref={field} className="comp-task-messages__to-input" value={text} placeholder={to.length === 0 ? "An agent or a person" : "Add"} aria-label="To" autoFocus={autoFocus}
        role="combobox" aria-expanded={open && flat.length > 0} aria-controls={listId} aria-activedescendant={open && flat[at] ? `${listId}-${at}` : undefined}
        autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false}
        onFocus={() => { setOpen(true); setAt(0); onOpen(); }} onClick={() => setOpen(true)} onBlur={() => { setOpen(false); setText(""); }}
        onChange={(event) => { setText(event.target.value); setAt(0); setOpen(true); }} onKeyDown={onKey} />
      {open && (
        <div ref={list} id={listId} className="comp-task-messages__contacts" role="listbox" aria-label="Agents and people" style={room !== null && room >= LIST_MIN_PX ? { maxHeight: room } : undefined} onMouseDown={(event) => event.preventDefault()}>
          {contacts.loading && <ContactsSkeleton />}
          {flat.length === 0 && !contacts.loading && <div className="comp-task-messages__contacts-title">Nobody found</div>}
          {groups.map((group) => (
            <div key={group.title} role="group" aria-label={group.title}>
              <div className="comp-task-messages__contacts-title">{group.title}</div>
              {group.items.map((contact) => {
                const index = flat.indexOf(contact);
                return (
                  <button type="button" key={partyKey(contact)} id={`${listId}-${index}`} role="option" tabIndex={-1} aria-selected={index === at}
                    className={`comp-task-messages__contact${index === at ? " comp-task-messages__contact--at" : ""}`} onMouseMove={() => setAt(index)} onClick={() => add(contact)}>
                    <ActorIcon actor={contact} size={16} />
                    <span className="comp-task-messages__contact-name">{contact.kind === "agent" ? name(contact) : contact.name}</span>
                    {contact.kind === "agent" && <span className="comp-task-messages__contact-reach">{REACH[String(contact.reach ?? null)]}</span>}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
