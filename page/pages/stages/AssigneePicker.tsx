import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Bot, User, UserX } from "lucide-react";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from "@rightplace/ui";
import { useAppletUiState } from "@rightplace/applet-sdk/v2";
import { useAppletCtx } from "../../compat/appletCtx.js";
import { ActorAvatar, usePeople } from "../../lib/people";
import { useContacts, type Contact } from "../../messages/messagesApi";
import { REACH } from "../../messages/messageText";
import type { Task, TaskAssignee } from "../../compat/stageAtoms";

/**
 * The person using this device, as an assignee, where RightPlace does not say who is signed in: the name is asked once
 * and kept on this device; its id is the name, as for any typed name. Empty until the person gave it.
 */
const ME_KEY = "rp:taskAssigneeMe";
const meOf = (name: string): TaskAssignee | null => (name.trim() ? { kind: "user", id: name.trim(), name: name.trim() } : null);

/** Agents offered where none has connected yet. `id` is the agent's product id. */
const AGENTS: TaskAssignee[] = [
  { kind: "agent", id: "claude-code", name: "Claude Code" },
  { kind: "agent", id: "codex", name: "Codex" },
];

/** An agent that took a ticket itself has its connection's id, one that was named by its program has "claude-code". */
const connectionOf = (assignee: TaskAssignee) => assignee.kind === "agent" && /^[0-9a-f]{8}-[0-9a-f-]{27}$/.test(assignee.id) ? assignee.id : undefined;

/** What an assignee is called on this screen. */
export function useAssigneeName(): (assignee: TaskAssignee) => string {
  const { agent } = usePeople();
  return useCallback((assignee) => agent(connectionOf(assignee))?.name || assignee.name, [agent]);
}

const keyOf = (assignee: TaskAssignee) => `${assignee.kind}:${assignee.id}`;

/** Everyone a board's tickets are assigned to, people first, each once. */
export function assigneesOf(tasks: Task[]): TaskAssignee[] {
  const seen = new Map<string, TaskAssignee>();
  const walk = (list: Task[]) => {
    for (const task of list) {
      if (task.assignee && !seen.has(keyOf(task.assignee))) seen.set(keyOf(task.assignee), task.assignee);
      walk(task.children ?? []);
    }
  };
  walk(tasks);
  return [...seen.values()].sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "user" ? -1 : 1));
}

/** The assignee's name, where one stands beside its icon. */
export function AssigneeName({ assignee }: { assignee: TaskAssignee }) {
  return <>{useAssigneeName()(assignee)}</>;
}

export function AssigneeIcon({ assignee, size = 13 }: { assignee?: TaskAssignee; size?: number }) {
  const typed = useAppletUiState<string>(useAppletCtx(), ME_KEY, "")[0].trim();
  const { me, people, agent } = usePeople();
  if (!assignee) return <UserX size={size} className="comp-task-assignee__icon opacity-70" />;
  if (assignee.kind === "agent" && agent(connectionOf(assignee))?.picture) {
    return <ActorAvatar className="comp-task-assignee__icon" size={size + 3} actor={{ kind: "agent", name: assignee.name, agent: { connectionId: assignee.id } }} />;
  }
  if (assignee.kind === "agent") return <Bot size={size} className="comp-task-assignee__icon text-blue-500" />;
  // Older tickets have a typed name: it is the person at this computer when it is the name they gave.
  const known = people.some((person) => person.accountId === assignee.id);
  return <ActorAvatar className="comp-task-assignee__icon" size={size + 3}
    actor={{ kind: "user", name: assignee.name, accountId: known ? assignee.id : !assignee.id || (typed !== "" && assignee.id === typed) ? me : undefined }} />;
}

/** One line of the menu. `hint`: how an agent can be reached, when it does not listen right now. */
export interface Choice { assignee: TaskAssignee; label: string; hint?: string }

/**
 * Whom the menu offers: everybody who can use the board, the agents that are connected, and whoever the board's tickets name
 * beside them. Words find an agent that is not connected now, too (there are over a hundred on a busy board).
 */
export function assigneeChoices({ people, agents, known, me, words, nameOf }: {
  people: TaskAssignee[]; agents: readonly Contact[]; known: TaskAssignee[]; me: TaskAssignee | null; words: string; nameOf(assignee: TaskAssignee): string;
}): Array<{ title: string; items: Choice[] }> {
  const asked = words.toLowerCase().split(/\s+/).filter(Boolean);
  const seen = new Set(me ? [keyOf(me)] : []);
  const take = (assignee: TaskAssignee, hint?: string): Choice[] => {
    const label = nameOf(assignee);
    if (seen.has(keyOf(assignee)) || !asked.every((word) => label.toLowerCase().includes(word))) return [];
    seen.add(keyOf(assignee));
    return [{ assignee, label, hint }];
  };
  const connected = (agent: Contact) => agent.reach === "listening" || agent.reach === "contact";
  const persons = people.flatMap((person) => take(person));
  const reached = agents.filter((agent) => asked.length > 0 || connected(agent)).flatMap((agent) => {
    const id = agent.agent?.connectionId ?? agent.agent?.product;
    return id ? take({ kind: "agent", id, name: agent.name || "Agent" }, agent.reach === "listening" ? undefined : REACH[String(agent.reach ?? null)]) : [];
  });
  const others = known.flatMap((assignee) => take(assignee));
  const offered = agents.some(connected) ? [] : AGENTS.flatMap((assignee) => take(assignee));
  return [{ title: "People", items: persons }, { title: "Agents", items: [...reached, ...offered] }, { title: "On this board", items: others }].filter((group) => group.items.length > 0);
}

/**
 * The menu that sets a ticket's assignee: nobody, the person themself ("Me"), a person who can use the board, a connected
 * agent, one the board already knows, or a typed name. A person's id is their account, an agent's its connection,
 * a typed name's the name itself.
 */
export function AssigneePicker({ value, known, onChange, children }: {
  value?: TaskAssignee;
  /** Assignees already used on the board. */
  known: TaskAssignee[];
  onChange(next: TaskAssignee | null): void | Promise<void>;
  /** The trigger button. */
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="comp-task-assignee__menu">
        {open && <Choices value={value} known={known} onPick={(next) => { setOpen(false); void onChange(next); }} />}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Choices({ value, known, onPick }: { value?: TaskAssignee; known: TaskAssignee[]; onPick(next: TaskAssignee | null): void }) {
  const ctx = useAppletCtx();
  const [myName, setMyName] = useAppletUiState<string>(ctx, ME_KEY, "");
  // Everybody who can use the board, by account; a typed name only where RightPlace cannot say who they are.
  const { people } = usePeople();
  const { agents } = useContacts(ctx, ctx.resourceId);
  const nameOf = useAssigneeName();
  const persons = people.map(({ accountId, name }): TaskAssignee => ({ kind: "user", id: accountId, name }));
  const me = persons[people.findIndex((person) => person.me)] ?? meOf(myName);
  const [askingMe, setAskingMe] = useState(false);
  const [meDraft, setMeDraft] = useState("");
  const [words, setWords] = useState("");
  const typed = words.trim();
  const groups = assigneeChoices({ people: persons, agents, known, me, words, nameOf });
  const root = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  // The menu takes the focus when it opens; what is typed goes into the field, also when the pointer stands on a line.
  useEffect(() => { const frame = requestAnimationFrame(() => field.current?.focus()); return () => cancelAnimationFrame(frame); }, []);
  const onKeyCapture = (event: KeyboardEvent) => {
    if (event.target instanceof HTMLInputElement || event.key.length !== 1 || event.key === " " || event.metaKey || event.ctrlKey || event.altKey) return;
    field.current?.focus();
    event.stopPropagation();
  };
  const onFieldKey = (event: KeyboardEvent) => {
    if (event.key === "Escape") return;
    event.stopPropagation();
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown") { event.preventDefault(); root.current?.querySelector<HTMLElement>("[role='menuitemcheckbox']")?.focus(); }
    if (event.key === "Enter" && typed && groups[0]) onPick(groups[0].items[0].assignee);
  };
  const saveMe = () => {
    const next = meOf(meDraft);
    if (!next) return;
    setMyName(next.name);
    onPick(next);
  };
  const is = (assignee: TaskAssignee) => !!value && keyOf(value) === keyOf(assignee);
  return (
    <div ref={root} onKeyDownCapture={onKeyCapture}>
      <input ref={field} className="comp-task-assignee__search" placeholder="Find a person or an agent" aria-label="Find a person or an agent" value={words}
        autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} onChange={(event) => setWords(event.target.value)} onKeyDown={onFieldKey} />
      <div className="comp-task-assignee__list">
        {!typed && (
          <DropdownMenuCheckboxItem className="comp-task-assignee__option" checked={!value} onCheckedChange={() => onPick(null)}>
            <AssigneeIcon />No assignee
          </DropdownMenuCheckboxItem>
        )}
        {!typed && (me ? (
          <DropdownMenuCheckboxItem className="comp-task-assignee__option comp-task-assignee__me" checked={is(me)} onCheckedChange={() => onPick(me)}>
            <AssigneeIcon assignee={me} /><span>Me</span><span className="comp-task-assignee__hint">{me.name}</span>
          </DropdownMenuCheckboxItem>
        ) : askingMe ? (
          <div className="comp-task-assignee__me-ask flex items-center gap-1 py-1 pl-[26px] pr-2" onKeyDown={(event) => event.stopPropagation()}>
            <input autoFocus className="comp-task-assignee__name min-w-0 flex-1 rounded border border-border bg-transparent px-1.5 py-0.5" placeholder="Your name"
              aria-label="Your name" autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} value={meDraft} onChange={(event) => setMeDraft(event.target.value)}
              onKeyDown={(event) => { if (event.key === "Enter") saveMe(); }} />
            <button type="button" className="comp-task-assignee__add rounded px-1.5 py-0.5 hover:bg-foreground/[0.08] disabled:opacity-70" disabled={!meDraft.trim()}
              onClick={saveMe}>Assign</button>
          </div>
        ) : (
          <button type="button" className="comp-task-assignee__option comp-task-assignee__me flex w-full items-center gap-1.5 rounded py-1.5 pl-[26px] pr-2 text-left hover:bg-foreground/[0.06]"
            onClick={() => setAskingMe(true)}>
            <AssigneeIcon assignee={{ kind: "user", id: "", name: "" }} />Me…
          </button>
        ))}
        {groups.map((group) => (
          <div key={group.title} role="group" aria-label={group.title}>
            <div className="comp-task-assignee__title">{group.title}</div>
            {group.items.map(({ assignee, label, hint }) => (
              <DropdownMenuCheckboxItem key={keyOf(assignee)} className="comp-task-assignee__option" checked={is(assignee)} onCheckedChange={() => onPick(assignee)}>
                <AssigneeIcon assignee={assignee} /><span className="comp-task-assignee__label">{label}</span>{hint && <span className="comp-task-assignee__hint">{hint}</span>}
              </DropdownMenuCheckboxItem>
            ))}
          </div>
        ))}
        {typed && (
          <div className="comp-task-assignee__other">
            <span className="comp-task-assignee__label">Assign to “{typed}”</span>
            <button type="button" className="comp-task-assignee__add" aria-label="Assign to this person" title="As a person" onClick={() => onPick({ kind: "user", id: typed, name: typed })}><User size={13} /></button>
            <button type="button" className="comp-task-assignee__add" aria-label="Assign to this agent" title="As an agent" onClick={() => onPick({ kind: "agent", id: typed, name: typed })}><Bot size={13} /></button>
          </div>
        )}
      </div>
    </div>
  );
}
