// Whom a decision asks (docs/decision-recipients-design.md): the chip on its card, who may see and answer it, and the filter
// that owner and admin have.
import { Check, ChevronDown, Users } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@rightplace/ui";
import { ActorAvatar, agentName, isMe, personName, usePeople } from "../lib/people";
import type { Decision, DecisionActor, RecipientCount } from "./decisionsApi";

/** "mine": what asks the person or anyone. Else "all", "anyone" or a key of `RecipientCount`. */
export type RecipientFilter = string;
export const MINE: RecipientFilter = "mine";

type All = ReturnType<typeof usePeople>;

/** Owner and admin of the board; on a board nobody shares, the person at this computer. */
export const manages = (all: All): boolean => {
  if (!all.shared) return true;
  const role = all.people.find((person) => person.me)?.role;
  return role === "owner" || role === "admin";
};

export const asksMe = (all: All, d: Pick<Decision, "to">): boolean => !d.to || (d.to.kind === "user" && isMe(all, d.to));

export const recipientName = (all: All, to: DecisionActor | null | undefined): string =>
  !to ? "Anyone" : to.kind === "user" ? personName(all, to) : agentName(all, to) || "Agent";

export function RecipientChip({ to }: { to: DecisionActor | null | undefined }) {
  const all = usePeople();
  // On a board of one person a question to anyone asks that person: nothing to say.
  if (!to && !all.shared) return null;
  return (
    <span className="comp-task-decision__to">to <span className="comp-task-decision__recipient">
      {to ? <ActorAvatar actor={to} size={16} className="comp-task-decision__recipient-avatar" /> : <Users size={13} aria-hidden />}{recipientName(all, to)}
    </span></span>
  );
}

/** Who closed it, where that is not plain: on a board of several, or when an agent answered. */
export function ClosedBy({ done, by }: { done: string; by: DecisionActor }) {
  const all = usePeople();
  if (!all.shared && by.kind === "user") return null;
  return (
    <span className="comp-task-decision__closed-by">{done} by <span className="comp-task-decision__recipient">
      <ActorAvatar actor={by} size={16} className="comp-task-decision__recipient-avatar" />{by.kind === "user" ? personName(all, by) : agentName(all, by) || "Agent"}
    </span></span>
  );
}

export interface RecipientMenuProps { value: RecipientFilter; counts: readonly RecipientCount[]; onChange(next: RecipientFilter): void }

export function RecipientMenu({ value, counts, onChange }: RecipientMenuProps) {
  const all = usePeople();
  const open = (key: string) => counts.find((one) => one.key === key)?.open ?? 0;
  const mine = counts.filter((one) => asksMe(all, one)).reduce((sum, one) => sum + one.open, 0);
  const total = counts.reduce((sum, one) => sum + one.open, 0);
  const people = [...all.people.map((person) => ({ key: `user:${person.accountId}`, to: { kind: "user" as const, accountId: person.accountId, name: person.name } as DecisionActor })),
    // Somebody who left the board can still be asked by an old question.
    ...counts.filter((one) => one.to?.kind === "user" && !all.people.some((person) => person.accountId === one.to!.accountId)).map(({ key, to }) => ({ key, to: to! }))];
  const agents = counts.filter((one) => one.to?.kind === "agent").map(({ key, to }) => ({ key, to: to! }));
  const chosen = [...people, ...agents].find((one) => one.key === value);
  const label = value === "all" ? "Everybody" : value === "anyone" ? "Anyone" : chosen ? recipientName(all, chosen.to) : "You and anyone";
  const item = (key: string, name: string, n: number, to?: DecisionActor) => (
    <DropdownMenuItem key={key} onSelect={() => onChange(key)} aria-checked={value === key || undefined} data-recipient={key}>
      <span className="comp-task-decisions__recipient-mark">{to ? <ActorAvatar actor={to} size={16} className="comp-task-decision__recipient-avatar" /> : (chosen ? key === value : key === (["all", "anyone"].includes(value) ? value : MINE)) && <Check size={13} aria-hidden />}</span>
      <span className="comp-task-decisions__recipient-name">{name}</span>{to && key === value && <Check size={13} aria-hidden />}<span className="comp-task-decisions__recipient-count">{n}</span>
    </DropdownMenuItem>
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="comp-task-decisions__recipients" aria-label={`Asked: ${label}`}><span className="comp-task-decisions__recipients-for">For:</span> <span className="comp-task-decisions__recipients-who">{label}</span><ChevronDown size={13} aria-hidden /></button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="comp-task-decisions__recipient-menu">
        {item(MINE, "You and anyone", mine)}
        {item("all", "Everybody", total)}
        {item("anyone", "Anyone", open("anyone"))}
        {people.length > 0 && <div className="comp-task-decisions__recipient-head">People</div>}
        {people.map(({ key, to }) => item(key, recipientName(all, to), open(key), to))}
        {agents.length > 0 && <div className="comp-task-decisions__recipient-head">Agents</div>}
        {agents.map(({ key, to }) => item(key, recipientName(all, to), open(key), to))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
