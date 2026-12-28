import { useCallback, useState, type ReactNode } from "react";
import { Bot, User, UserX } from "lucide-react";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from "@rightplace/ui";
import { useAppletUiState } from "@rightplace/applet-sdk/v2";
import { useAppletCtx } from "../../compat/appletCtx.js";
import { ActorAvatar, usePeople } from "../../lib/people";
import type { Task, TaskAssignee } from "../../compat/stageAtoms";

/**
 * The person using this device, as an assignee, where RightPlace does not say who is signed in: the name is asked once
 * and kept on this device; its id is the name, as for any typed name. Empty until the person gave it.
 */
const ME_KEY = "rp:taskAssigneeMe";
const meOf = (name: string): TaskAssignee | null => (name.trim() ? { kind: "user", id: name.trim(), name: name.trim() } : null);

/** Agents offered before any ticket names one. `id` is the agent's product id. */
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

/**
 * The menu that sets a ticket's assignee: nobody, the person themself ("Me"), a person or agent
 * the board already knows, a known agent, or a typed name. A person's id is their account,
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
  const ctx = useAppletCtx();
  const [myName, setMyName] = useAppletUiState<string>(ctx, ME_KEY, "");
  // Everybody who can use the board, by account; a typed name only where RightPlace cannot say who they are.
  const { people } = usePeople();
  const nameOf = useAssigneeName();
  const persons = people.map(({ accountId, name }): TaskAssignee => ({ kind: "user", id: accountId, name }));
  const me = persons[people.findIndex((person) => person.me)] ?? meOf(myName);
  const [askingMe, setAskingMe] = useState(false);
  const [meDraft, setMeDraft] = useState("");
  const [name, setName] = useState("");
  const [open, setOpen] = useState(false);
  const options = [...new Map([...persons, ...known, ...AGENTS].map((entry) => [keyOf(entry), entry] as const)).values()]
    .filter((option) => !me || keyOf(option) !== keyOf(me));
  const saveMe = () => {
    const next = meOf(meDraft);
    if (!next) return;
    setMyName(next.name);
    setAskingMe(false);
    pick(next);
  };
  const pick = (next: TaskAssignee | null) => { setOpen(false); setName(""); void onChange(next); };
  const typed = name.trim();
  const add = (kind: TaskAssignee["kind"]) => { if (typed) pick({ kind, id: typed, name: typed }); };
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="comp-task-assignee__menu w-56">
        <DropdownMenuCheckboxItem className="comp-task-assignee__option" checked={!value} onCheckedChange={() => pick(null)}>
          <AssigneeIcon />No assignee
        </DropdownMenuCheckboxItem>
        {me ? (
          <DropdownMenuCheckboxItem className="comp-task-assignee__option comp-task-assignee__me" checked={!!value && keyOf(value) === keyOf(me)}
            onCheckedChange={() => pick(me)}>
            <AssigneeIcon assignee={me} /><span>Me</span><span className="comp-task-assignee__me-name text-muted-foreground">{me.name}</span>
          </DropdownMenuCheckboxItem>
        ) : askingMe ? (
          <div className="comp-task-assignee__me-ask flex items-center gap-1 py-1 pl-[26px] pr-2" onKeyDown={(event) => event.stopPropagation()}>
            <input autoFocus className="comp-task-assignee__name min-w-0 flex-1 rounded border border-border bg-transparent px-1.5 py-0.5" placeholder="Your name"
              aria-label="Your name" value={meDraft} onChange={(event) => setMeDraft(event.target.value)}
              onKeyDown={(event) => { if (event.key === "Enter") saveMe(); }} />
            <button type="button" className="comp-task-assignee__add rounded px-1.5 py-0.5 hover:bg-foreground/[0.08] disabled:opacity-70" disabled={!meDraft.trim()}
              onClick={saveMe}>Assign</button>
          </div>
        ) : (
          <button type="button" className="comp-task-assignee__option comp-task-assignee__me flex w-full items-center gap-1.5 rounded py-1.5 pl-[26px] pr-2 text-left hover:bg-foreground/[0.06]"
            onClick={() => setAskingMe(true)}>
            <AssigneeIcon assignee={{ kind: "user", id: "", name: "" }} />Me…
          </button>
        )}
        {options.map((option) => (
          <DropdownMenuCheckboxItem key={keyOf(option)} className="comp-task-assignee__option" checked={!!value && keyOf(value) === keyOf(option)}
            onCheckedChange={() => pick(option)}>
            <AssigneeIcon assignee={option} />{nameOf(option)}
          </DropdownMenuCheckboxItem>
        ))}
        <div className="comp-task-assignee__other mt-1 flex items-center gap-1 border-t border-border px-2 pt-2 pb-1" onKeyDown={(event) => event.stopPropagation()}>
          <input className="comp-task-assignee__name min-w-0 flex-1 rounded border border-border bg-transparent px-1.5 py-0.5" placeholder="Other name"
            aria-label="Other assignee name" value={name} onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Enter") add("user"); }} />
          <button type="button" className="comp-task-assignee__add rounded p-1 hover:bg-foreground/[0.08] disabled:opacity-70" disabled={!typed}
            aria-label="Assign to this person" title="Person" onClick={() => add("user")}><User size={13} /></button>
          <button type="button" className="comp-task-assignee__add rounded p-1 hover:bg-foreground/[0.08] disabled:opacity-70" disabled={!typed}
            aria-label="Assign to this agent" title="Agent" onClick={() => add("agent")}><Bot size={13} /></button>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
