// The menu of "@" (agents and people) and "/" (tickets and Resources) over a text field, where it is typed.
import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import { createPortal } from "react-dom";
import { Box } from "lucide-react";
import { fuzzyMatchText } from "../lib/fuzzyText";
import { personName, usePeople } from "../lib/people";
import { ticketLabel } from "../lib/ticketNumber";
import { ActorIcon } from "../messages/ActorIcon";
import { useAddressees } from "../messages/MessageComposer";
import { REACH } from "../messages/messageText";
import { boardSearchEntries, searchBoard, searchTarget } from "../table/boardSearch";
import { useMentionBoard, useTicketLook, type MentionBoard } from "./mentionBoard";
import { agentAddress, personAddress, resourceAddress, ticketAddress, ticketToken, type Mention, type Trigger } from "./mentionText";
import "./mentions.css";

const MOST = 8;
const WIDTH = 380;
const HEIGHT = 300;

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
    ...agents.filter((agent) => agent.agent?.connectionId && words(agent.name ?? "", trigger.query)).slice(0, MOST).map((agent): Item => ({
      key: `agent:${agent.agent!.connectionId}`, group: "Agents", icon: <ActorIcon actor={agent} size={16} />, label: agent.name ?? "Agent", detail: REACH[String(agent.reach)],
      mention: { token: `@${agent.name ?? "Agent"}`, address: agentAddress(agent.agent!.connectionId!) },
    })),
    ...people.map((person) => ({ person, name: personName(all, person) })).filter(({ person, name }) => person.accountId && words(name, trigger.query)).slice(0, MOST).map(({ person, name }): Item => ({
      key: `user:${person.accountId}`, group: "People", icon: <ActorIcon actor={person} size={16} />, label: name, mention: { token: `@${name}`, address: personAddress(person.accountId!) },
    })),
  ], [agents, people, all, trigger.query]);
  return <Menu {...menu} items={items} />;
}

interface Row { id: string; name: string; type: string }
function Places({ board, trigger, ...menu }: MentionMenuProps & { board: MentionBoard }) {
  const { tasks, groups, prefix, resourceId, projectId, recent, ctx } = board;
  const look = useTicketLook()!;
  const entries = useMemo(() => boardSearchEntries({ tasks, groupsState: groups, views: [], pipelines: [] }, prefix), [tasks, groups, prefix]);
  const [resources, setResources] = useState<readonly Row[]>([]);
  useEffect(() => {
    let live = true;
    const list = (ctx as { sdk?: { resources?: { list(projectId: string): Promise<Row[]> } } }).sdk?.resources?.list;
    if (list && projectId) list(projectId).then((rows) => { if (live) setResources(rows.filter((row) => row.id !== resourceId)); }, () => {});
    return () => { live = false; };
  }, [ctx, projectId, resourceId]);
  const query = trigger.query.trim();
  const items = useMemo<Item[]>(() => {
    const ids = query
      ? (searchBoard(entries, query, { ticketPrefix: prefix }) ?? []).map((row) => searchTarget(row.id)).filter((row) => row?.kind === "ticket").map((row) => row!.id)
      : [...recent, ...[...tasks].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)).map((task) => task.id)];
    const tickets = [...new Set(ids)].flatMap((id): Item[] => {
      const now = look(resourceId, id);
      return now ? [{ key: `ticket:${id}`, group: "Tickets", icon: <i className="rp-mention__status" data-status={now.status} />, lead: now.label, label: now.title, mention: { token: ticketToken(now.label, now.title), address: ticketAddress(resourceId, id) } }] : [];
    });
    const found = resources.map((row) => ({ row, score: query ? fuzzyMatchText(row.name, query)?.score ?? null : 0 })).filter((one) => one.score !== null).sort((a, b) => b.score! - a.score!);
    return [
      ...tickets.slice(0, query ? MOST : 6),
      ...found.slice(0, query ? MOST : 4).map(({ row }): Item => ({ key: `resource:${row.id}`, group: "Resources", icon: <Box size={14} aria-hidden />, label: row.name, detail: kindName(row.type), mention: { token: row.name.replace(/\s+/g, " ").trim(), address: resourceAddress(row.id) } })),
    ];
  }, [entries, query, prefix, recent, tasks, look, resourceId, resources]);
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
