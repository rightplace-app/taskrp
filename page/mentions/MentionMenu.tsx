// The menu of "@" (agents and people) and "/" (tickets, groups, pipelines, Resources and decisions) over a text field, where it is typed.
import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import { createPortal } from "react-dom";
import { Box } from "lucide-react";
import { fuzzyMatchText } from "../lib/fuzzyText";
import { agentName, personName, usePeople } from "../lib/people";
import { ticketLabel } from "../lib/ticketNumber";
import { ActorIcon } from "../messages/ActorIcon";
import { useAddressees } from "../messages/MessageComposer";
import { REACH } from "../messages/messageText";
import { listDecisions, type Decision } from "../decisions/decisionsApi";
import { boardSearchEntries, searchBoard, searchTarget } from "../table/boardSearch";
import { listGroups } from "../table/groups";
import { useMentionBoard, useTicketLook, type MentionBoard } from "./mentionBoard";
import { agentAddress, itemAddress, personAddress, resourceAddress, ticketAddress, ticketToken, titleToken, type Mention, type PlaceKind, type Trigger } from "./mentionText";
import "./mentions.css";

const MOST = 8;
const WIDTH = 380;
const HEIGHT = 300;
/** Decisions are asked of the board once the typing rests so long. */
const REST_MS = 150;
/** Of each kind before anything is typed. */
const FIRST = { ticket: 6, group: 3, pipeline: 3, resource: 4, decision: 3 };
const TITLES = { ticket: "Tickets", group: "Groups", pipeline: "Pipelines" } as const;

interface Item { key: string; group: string; mention: Mention; icon: ReactNode; lead?: string | null; label: string; detail?: string }
export interface MenuKeys { /** True when the key was the menu's. */ key(name: string): boolean }

export interface MentionMenuProps {
  trigger: Trigger;
  /** Where the sign stands on the screen. */
  at: { left: number; top: number; bottom: number };
  keys: Ref<MenuKeys>;
  onPick(mention: Mention): void;
  onClose(): void;
}

export function MentionMenu(props: MentionMenuProps) {
  const board = useMentionBoard();
  if (!board) return null;
  return props.trigger.sign === "@" ? <People {...props} board={board} /> : <Places {...props} board={board} />;
}

const words = (text: string, query: string) => query.toLowerCase().split(/\s+/).filter(Boolean).every((word) => text.toLowerCase().includes(word));

function People({ board, trigger, ...menu }: MentionMenuProps & { board: MentionBoard }) {
  const { agents, people } = useAddressees(board.ctx, board.resourceId);
  const all = usePeople();
  const items = useMemo<Item[]>(() => [
    ...agents.map((agent) => ({ agent, name: agentName(all, agent) || "Agent" })).filter(({ agent, name }) => agent.agent?.connectionId && words(`${name} ${agent.name ?? ""}`, trigger.query)).slice(0, MOST).map(({ agent, name }): Item => ({
      key: `agent:${agent.agent!.connectionId}`, group: "Agents", icon: <ActorIcon actor={agent} size={16} />, label: name, detail: REACH[String(agent.reach)],
      // A nickname is this person's own: the text, which others may read, has the agent's name.
      mention: { token: `@${agent.name ?? "Agent"}`, address: agentAddress(agent.agent!.connectionId!) },
    })),
    ...people.map((person) => ({ person, name: personName(all, person) })).filter(({ person, name }) => person.accountId && words(name, trigger.query)).slice(0, MOST).map(({ person, name }): Item => ({
      key: `user:${person.accountId}`, group: "People", icon: <ActorIcon actor={person} size={16} />, label: name, mention: { token: `@${name}`, address: personAddress(person.accountId!) },
    })),
  ], [agents, people, all, trigger.query]);
  return <Menu {...menu} items={items} />;
}

const DECISION_STATE: Record<Decision["state"], string> = { open: "Open", answered: "Answered", canceled: "Canceled", expired: "Expired" };
/** The decisions whose question has the words of `query`, open ones first; before anything is typed, only open ones. */
function useDecisions(ctx: unknown, query: string): readonly Decision[] {
  const [found, setFound] = useState<readonly Decision[]>([]);
  useEffect(() => {
    let live = true;
    const read = () => listDecisions(ctx, query ? "all" : "open", { limit: query ? MOST : FIRST.decision, ...(query ? { query } : {}) }).then((page) => { if (live) setFound(page.items); }, () => { if (live) setFound([]); });
    const timer = setTimeout(() => void read(), query ? REST_MS : 0);
    return () => { live = false; clearTimeout(timer); };
  }, [ctx, query]);
  // What was found for the words before these may not fit them any more.
  return useMemo(() => {
    const words = query.toLowerCase().split(/\s+/);
    return found.filter((one) => words.every((word) => one.question.toLowerCase().includes(word)));
  }, [found, query]);
}

interface Row { id: string; name: string; type: string }
function Places({ board, trigger, ...menu }: MentionMenuProps & { board: MentionBoard }) {
  const { tasks, groups, pipelines, prefix, resourceId, projectId, recent, ctx } = board;
  const look = useTicketLook()!;
  const entries = useMemo(() => boardSearchEntries({ tasks, groupsState: groups, views: [], pipelines: pipelines ?? [] }, prefix), [tasks, groups, pipelines, prefix]);
  const [resources, setResources] = useState<readonly Row[]>([]);
  useEffect(() => {
    let live = true;
    const list = (ctx as { sdk?: { resources?: { list(projectId: string): Promise<Row[]> } } }).sdk?.resources?.list;
    if (list && projectId) list(projectId).then((rows) => { if (live) setResources(rows.filter((row) => row.id !== resourceId)); }, () => {});
    return () => { live = false; };
  }, [ctx, projectId, resourceId]);
  const query = trigger.query.trim();
  const decisions = useDecisions(ctx, query);
  const items = useMemo<Item[]>(() => {
    // Best match first, also between the kinds: a group that is called what was typed stands over tickets that only hold the words.
    const hits = query ? (searchBoard(entries, query, { ticketPrefix: prefix }) ?? []).flatMap((row) => searchTarget(row.id) ?? []) : [];
    const ids = query ? hits.filter((hit) => hit.kind === "ticket").map((hit) => hit.id) : [...recent, ...[...tasks].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)).map((task) => task.id)];
    const place = (kind: PlaceKind, id: string, title: string, detail?: string): Item => ({
      key: `${kind}:${id}`, group: kind === "decision" ? "Decisions" : TITLES[kind], icon: <i className="rp-mention__kind" data-kind={kind} />, label: title, ...(detail ? { detail } : {}),
      mention: { token: titleToken(title), address: itemAddress(resourceId, kind, id) },
    });
    const named = new Map<string, string>([...listGroups(groups).map((one) => [`group:${one.id}`, one.title] as const), ...(pipelines ?? []).map((one) => [`pipeline:${one.id}`, one.title] as const)]);
    const places = (kind: "group" | "pipeline") => (query ? hits.filter((hit) => hit.kind === kind).map((hit) => hit.id) : [...named.keys()].filter((key) => key.startsWith(`${kind}:`)).map((key) => key.slice(kind.length + 1)))
      .slice(0, query ? MOST : FIRST[kind]).map((id) => place(kind, id, named.get(`${kind}:${id}`) ?? ""));
    const tickets = [...new Set(ids)].flatMap((id): Item[] => {
      const now = look(resourceId, id);
      return now ? [{ key: `ticket:${id}`, group: "Tickets", icon: <i className="rp-mention__status" data-status={now.status} />, lead: now.label, label: now.title, mention: { token: ticketToken(now.label, now.title), address: ticketAddress(resourceId, id) } }] : [];
    }).slice(0, query ? MOST : FIRST.ticket);
    const first = (kind: string) => { const at = hits.findIndex((hit) => hit.kind === kind); return at < 0 ? hits.length : at; };
    const board = [{ kind: "ticket", items: tickets }, { kind: "group", items: places("group") }, { kind: "pipeline", items: places("pipeline") }].sort((a, b) => first(a.kind) - first(b.kind));
    const found = resources.map((row) => ({ row, score: query ? fuzzyMatchText(row.name, query)?.score ?? null : 0 })).filter((one) => one.score !== null).sort((a, b) => b.score! - a.score!);
    return [
      ...board.flatMap((one) => one.items),
      ...found.slice(0, query ? MOST : FIRST.resource).map(({ row }): Item => ({ key: `resource:${row.id}`, group: "Resources", icon: <Box size={14} aria-hidden />, label: row.name, detail: kindName(row.type), mention: { token: row.name.replace(/\s+/g, " ").trim(), address: resourceAddress(row.id) } })),
      // Last: they come a moment later, and nothing above may move under the finger.
      ...decisions.map((one) => place("decision", one.id, one.question, DECISION_STATE[one.state])),
    ];
  }, [entries, query, prefix, recent, tasks, look, resourceId, resources, groups, pipelines, decisions]);
  return <Menu {...menu} items={items} />;
}

/** "rightplace.docs.note" → "Docs note", "spreadsheets" → "Spreadsheets". */
function kindName(type: string): string {
  const text = type.split(".").slice(-2).join(" ").replace(/[-_]/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function Menu({ items, at, keys, onPick, onClose }: Omit<MentionMenuProps, "trigger"> & { items: readonly Item[] }) {
  const [chosen, setChosen] = useState(0);
  const now = Math.min(chosen, Math.max(0, items.length - 1));
  const list = useRef<HTMLDivElement>(null);
  const first = items[0]?.key;
  useEffect(() => { setChosen(0); }, [first]);
  useLayoutEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [now, items]);
  useImperativeHandle(keys, () => ({
    key: (name) => {
      if (items.length === 0) return false;
      if (name === "ArrowDown") setChosen((now + 1) % items.length);
      else if (name === "ArrowUp") setChosen((now + items.length - 1) % items.length);
      else if (name === "Enter" || name === "Tab") onPick(items[now].mention);
      else if (name === "Escape") onClose();
      else return false;
      return true;
    },
  }), [items, now, onPick, onClose]);
  if (items.length === 0) return null;
  const above = window.innerHeight - at.bottom < HEIGHT && at.top > window.innerHeight - at.bottom;
  const left = Math.max(8, Math.min(at.left, window.innerWidth - WIDTH - 8));
  return createPortal(
    <div ref={list} className="comp-mention-menu" role="listbox" aria-label="Mention" style={{ left, width: WIDTH, maxHeight: HEIGHT, ...(above ? { bottom: window.innerHeight - at.top + 4 } : { top: at.bottom + 4 }) }}
      // The field keeps the caret.
      onMouseDown={(event) => event.preventDefault()}>
      {items.map((item, i) => (
        <div key={item.key}>
          {item.group !== items[i - 1]?.group && <p className="comp-mention-menu__title">{item.group}</p>}
          <button type="button" role="option" aria-selected={i === now} className="comp-mention-menu__item" data-rp-id={item.key.slice(item.key.indexOf(":") + 1)} data-rp-type={`task.mention.${item.key.slice(0, item.key.indexOf(":"))}`} data-rp-label={item.label} onMouseMove={() => setChosen(i)} onClick={() => onPick(item.mention)}>
            <span className="comp-mention-menu__icon">{item.icon}</span>
            {item.lead && <span className="comp-mention-menu__lead">{item.lead}</span>}
            <span className="comp-mention-menu__label">{item.label}</span>
            {item.detail && <span className="comp-mention-menu__lead">{item.detail}</span>}
          </button>
        </div>
      ))}
    </div>,
    document.body,
  );
}
