import { useState, type ReactNode } from "react";
import { Bot, User, UserX } from "lucide-react";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from "@rightplace/ui";
import { useAppletUiState } from "@rightplace/applet-sdk/v2";
import { useAppletCtx } from "../../compat/appletCtx.js";
import { usePicture } from "../../lib/people";
import type { Task, TaskAssignee } from "../../compat/stageAtoms";

/**
 * The person using this device, as an assignee. RightPlace does not tell an Applet's page who
 * is signed in yet, so the name is asked once and kept on this device; its id is the name, as
 * for any typed name. Empty until the person gave it.
 */
const ME_KEY = "rp:taskAssigneeMe";
const meOf = (name: string): TaskAssignee | null => (name.trim() ? { kind: "user", id: name.trim(), name: name.trim() } : null);

/** Agents offered before any ticket names one. `id` is the agent's product id. */
const AGENTS: TaskAssignee[] = [
  { kind: "agent", id: "claude-code", name: "Claude Code" },
  { kind: "agent", id: "codex", name: "Codex" },
];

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

export function AssigneeIcon({ assignee, size = 13 }: { assignee?: TaskAssignee; size?: number }) {
  const name = useAppletUiState<string>(useAppletCtx(), ME_KEY, "")[0].trim();
  // An assignee has a typed name, not an account: it is the person at this computer when it is the name they gave.
  const picture = usePicture(assignee?.kind === "user" && (!assignee.id || assignee.id === name) ? { kind: "user" } : null);
  if (!assignee) return <UserX size={size} className="comp-task-assignee__icon opacity-50" />;
  if (picture) return <img src={picture} width={size + 3} height={size + 3} alt="" className="comp-task-assignee__icon comp-task-assignee__icon--picture rounded-full object-cover" draggable={false} />;
  return assignee.kind === "agent"
    ? <Bot size={size} className="comp-task-assignee__icon text-blue-500" />
    : <User size={size} className="comp-task-assignee__icon" />;
}

/**
 * The menu that sets a ticket's assignee: nobody, the person themself ("Me"), a person or agent
 * the board already knows, a known agent, or a typed name. A typed name's id is the name itself until RightPlace tells the
 * page who its people are.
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
  const me = meOf(myName);
  const [askingMe, setAskingMe] = useState(false);
  const [meDraft, setMeDraft] = useState("");
  const [name, setName] = useState("");
  const [open, setOpen] = useState(false);
  const options = [...known, ...AGENTS.filter((agent) => !known.some((entry) => keyOf(entry) === keyOf(agent)))]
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
            <AssigneeIcon assignee={me} /><span>Me</span><span className="comp-task-assignee__me-name opacity-60">{me.name}</span>
          </DropdownMenuCheckboxItem>
        ) : askingMe ? (
          <div className="comp-task-assignee__me-ask flex items-center gap-1 py-1 pl-[26px] pr-2" onKeyDown={(event) => event.stopPropagation()}>
            <input autoFocus className="comp-task-assignee__name min-w-0 flex-1 rounded border border-border bg-transparent px-1.5 py-0.5" placeholder="Your name"
              aria-label="Your name" value={meDraft} onChange={(event) => setMeDraft(event.target.value)}
              onKeyDown={(event) => { if (event.key === "Enter") saveMe(); }} />
            <button type="button" className="comp-task-assignee__add rounded px-1.5 py-0.5 hover:bg-foreground/[0.08] disabled:opacity-40" disabled={!meDraft.trim()}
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
            <AssigneeIcon assignee={option} />{option.name}
          </DropdownMenuCheckboxItem>
        ))}
        <div className="comp-task-assignee__other mt-1 flex items-center gap-1 border-t border-border px-2 pt-2 pb-1" onKeyDown={(event) => event.stopPropagation()}>
          <input className="comp-task-assignee__name min-w-0 flex-1 rounded border border-border bg-transparent px-1.5 py-0.5" placeholder="Other name"
            aria-label="Other assignee name" value={name} onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Enter") add("user"); }} />
          <button type="button" className="comp-task-assignee__add rounded p-1 hover:bg-foreground/[0.08] disabled:opacity-40" disabled={!typed}
            aria-label="Assign to this person" title="Person" onClick={() => add("user")}><User size={13} /></button>
          <button type="button" className="comp-task-assignee__add rounded p-1 hover:bg-foreground/[0.08] disabled:opacity-40" disabled={!typed}
            aria-label="Assign to this agent" title="Agent" onClick={() => add("agent")}><Bot size={13} /></button>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
