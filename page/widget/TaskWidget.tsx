// The Task widget (docs/mockups/task-widget-mockup.html): a global widget of the app's right panel, 180 to 450 px wide. It
// works like a phone: a list, and a press opens the detail over it. Messages and groups of one board, which the person picks.
// The owner changed four things after the mockup (2026-12-27): the app's own tabs, group rows as in the left sidebar, a search
// over both lists, and a new message.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, ChevronLeft, ExternalLink, SquarePen } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, SearchInput, SegmentedToggle } from "@rightplace/ui";
import { getAppletUiState, setAppletUiState, type AppletCtx } from "@rightplace/applet-sdk/v2";
import { AppletCtxProvider } from "../compat/appletCtx.js";
import type { Label } from "../compat/stageAtoms";
import { useNow } from "../feed/FeedRow";
import { setFrameCtx } from "../host-stubs/frame-ctx.js";
import { setTaskCtx } from "../host.js";
import { useBoardValue } from "../lib/boardChanges";
import { ErrorNote } from "../lib/ErrorNote";
import { PeopleProvider } from "../lib/people";
import { ticketLabel } from "../lib/ticketNumber";
import { MentionBoardProvider, type MentionBoard } from "../mentions/mentionBoard";
import { itemAddress, messageAddress, resourceAddress, ticketAddress } from "../mentions/mentionText";
import { call, markMentionsRead, MESSAGES, useThreads } from "../messages/messagesApi";
import { Inbox } from "../messages/MessagesView";
import { ThreadView } from "../messages/ThreadView";
import { EMPTY_GROUPS, listGroups } from "../table/groups";
import "../pages/stages/task-skeleton.css";
import { boardCtx } from "./boardCtx";
import { flat, GroupPage, GroupsPage, Lines, Note, TicketPage } from "./BoardPages";
import { openNewMessage } from "./NewMessage";
import { useBoard } from "./useBoard";
import "./task-widget.css";

/** Its id in applet.json. */
export const WIDGET_PATH = "panel/task-widget";
const BOARD_TYPE = "rightplace.task.item";
/** The board the person picked, on this device. */
const BOARD_KEY = "rp:taskWidgetBoard";

interface BoardChoice { id: string; name: string; project: string | null }
type Tab = "messages" | "groups";
interface Page { kind: Tab | "thread" | "group" | "ticket"; id: string }
type Stacks = Record<Tab, Page[]>;
const START: Stacks = { messages: [{ kind: "messages", id: "" }], groups: [{ kind: "groups", id: "" }] };
const TABS: readonly Tab[] = ["messages", "groups"];
/** Typing rests this long before the messages are searched. */
const SEARCH_MS = 200;

/** The boards on this computer, by name. */
async function readBoards({ sdk }: AppletCtx): Promise<BoardChoice[]> {
  const [boards, projects] = await Promise.all([sdk.resources!.listByType(BOARD_TYPE), sdk.projects?.list().catch(() => []) ?? []]);
  const names = new Map(projects.map((project) => [project.id, project.name]));
  return boards.map(({ id, name, projectId }) => ({ id, name, project: names.get(projectId) ?? null }))
    .sort((a, b) => a.name.localeCompare(b.name) || (a.project ?? "").localeCompare(b.project ?? ""));
}

/** Refusals before the person sees one: after 1, 2 and 4 seconds. */
const QUIET_TRIES = 3;

export function TaskWidget({ ctx }: { ctx: AppletCtx }) {
  const [boards, setBoards] = useState<BoardChoice[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const reload = useCallback(() => { readBoards(ctx).then((read) => { setBoards(read); setError(null); }, setError); }, [ctx]);
  // Both at once: the list of boards must not flash before the chosen one.
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // RightPlace refuses what a page asks before it has read the page's permissions, which on a busy computer comes after the
    // page is there (2026-12-27: "Scope 'resources:read' not granted"). So a refusal is tried again, and said only when it lasts.
    const open = (tries: number) => void Promise.all([readBoards(ctx), getAppletUiState<string | null>(ctx, BOARD_KEY, null)])
      .then(([read, id]) => { if (live) { setSaved(id); setBoards(read); setError(null); } }, (cause) => {
        if (!live) return;
        if (tries >= QUIET_TRIES) setError(cause);
        timer = setTimeout(() => open(tries + 1), Math.min(1000 * 2 ** tries, 30_000));
      });
    open(0);
    return () => { live = false; clearTimeout(timer); };
  }, [ctx]);
  const choose = useCallback((id: string) => { setSaved(id); void setAppletUiState(ctx, BOARD_KEY, id).catch(() => {}); }, [ctx]);
  const chosen = boards?.find((board) => board.id === saved) ?? (boards?.length === 1 ? boards[0] : undefined);
  const bound = useMemo(() => {
    if (!chosen) return null;
    const own = boardCtx(ctx, chosen.id);
    setTaskCtx(own);
    setFrameCtx(own);
    return own;
  }, [ctx, chosen?.id]);
  if (chosen && bound) {
    return <AppletCtxProvider value={bound}><BoardWidget key={chosen.id} ctx={bound} board={chosen} boards={boards!} onBoard={choose} onBoards={reload} /></AppletCtxProvider>;
  }
  return (
    <section className="comp-task-widget" aria-label="Task">
      <header className="comp-task-widget__bar" style={{ height: "var(--toolbar-height)" }}><span className="comp-task-widget__title">{boards?.length ? "Choose a board" : "Task"}</span></header>
      <div className="comp-task-widget__page">
        {error != null ? <ErrorNote className="comp-task-widget__note" text="The boards could not be read." error={error} />
          : !boards ? <Lines />
          : boards.length === 0 ? <Note>No Task boards yet</Note>
          : <div className="comp-task-widget__list">{boards.map((board) => (
            <button key={board.id} type="button" className="comp-task-widget__row comp-task-widget__choice" onClick={() => choose(board.id)} data-rp-id={board.id} data-rp-type="resource:rightplace.task.item" data-rp-label={board.name}>
              <BoardName board={board} />
            </button>
          ))}</div>}
      </div>
    </section>
  );
}

const BoardName = ({ board }: { board: BoardChoice }) => (
  <span className="comp-task-widget__names"><span className="comp-task-widget__cut">{board.name}</span>{board.project && <span className="comp-task-widget__cut comp-task-widget__muted">{board.project}</span>}</span>
);

interface BoardWidgetProps { ctx: AppletCtx; board: BoardChoice; boards: readonly BoardChoice[]; onBoard(id: string): void; onBoards(): void }

function BoardWidget({ ctx, board: chosen, boards, onBoard, onBoards }: BoardWidgetProps) {
  const id = chosen.id;
  /** What is typed over each list. */
  const [typed, setTyped] = useState<Record<Tab, string>>({ messages: "", groups: "" });
  const [query, setQuery] = useState("");
  useEffect(() => {
    const next = typed.messages.trim();
    const timer = setTimeout(() => setQuery(next), next ? SEARCH_MS : 0);
    return () => clearTimeout(timer);
  }, [typed.messages]);
  const threads = useThreads(ctx, id, { place: "inbox", query, unread: false, important: false, label: null });
  const [labels] = useBoardValue<Label[]>(ctx, id, NO_LABELS, () => call<Label[]>(ctx, "listLabels", {}));
  const now = useNow();
  const [tab, setTab] = useState<Tab>("messages");
  // A tab keeps its place, and Back returns to where the person came from.
  const [stacks, setStacks] = useState<Stacks>(START);
  /** How the shown page came: over the one before it, or from under it. */
  const [motion, setMotion] = useState<"in" | "out" | null>(null);
  const root = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const stack = stacks[tab], top = stack.at(-1)!, before = stack.at(-2);
  // The list of messages needs nothing of the board; an opened one names tickets.
  const { board, error } = useBoard(ctx, top.kind !== "messages");

  const push = useCallback((kind: Page["kind"], pageId: string) => {
    setMotion("in");
    setStacks((all) => ({ ...all, [tab]: [...all[tab], { kind, id: pageId }] }));
  }, [tab]);
  const back = useCallback(() => {
    setMotion("out");
    setStacks((all) => (all[tab].length > 1 ? { ...all, [tab]: all[tab].slice(0, -1) } : all));
  }, [tab]);
  const openTicket = useCallback((ticket: string) => { push("ticket", ticket); markMentionsRead(ctx, ticket); }, [push, ctx]);
  const openGroup = useCallback((group: string) => push("group", group), [push]);
  const openThread = useCallback((thread: { id: string }) => push("thread", thread.id), [push]);
  const openAt = useCallback((address: string) => { void Promise.resolve(ctx.sdk.openExternal?.(address)).catch((cause) => console.warn("[task] the board did not open:", cause)); }, [ctx]);

  // The keyboard goes on in the page that is shown.
  const depth = stack.length;
  const shownDepth = useRef(depth);
  useEffect(() => {
    if (shownDepth.current === depth) return;
    shownDepth.current = depth;
    root.current?.querySelector<HTMLElement>(".comp-task-widget__page--shown")?.focus({ preventScroll: true });
  }, [depth]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const field = event.target as HTMLElement;
      if (field.matches?.("input, textarea, [contenteditable=true]")) field.blur();
      else back();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [back]);

  const mentions = useMemo<MentionBoard>(() => ({
    ctx, resourceId: id, projectId: null, tasks: board?.stage.tasks ?? [], groups: board?.groups ?? EMPTY_GROUPS, prefix: board?.stage.ticketPrefix, recent: [], openTicket,
    // Pipelines and decisions are not in the widget: the board shows them.
    openPlace: (kind, place) => (kind === "group" ? openGroup(place) : openAt(itemAddress(id, kind, place))),
  }), [ctx, id, board, openTicket, openGroup, openAt]);

  const numberOf = (ticket: string) => ticketLabel(board?.stage.ticketPrefix, board && flat(board.stage.tasks).find((task) => task.id === ticket)?.number) ?? "Ticket";
  const nameOf = ({ kind, id: page }: Page) => kind === "messages" ? "Messages" : kind === "groups" ? "Groups" : kind === "thread" ? "Message"
    : kind === "ticket" ? numberOf(page) : (board && listGroups(board.groups).find((group) => group.id === page)?.title) ?? "Group";
  const address = top.kind === "ticket" ? ticketAddress(id, top.id) : top.kind === "thread" ? messageAddress(id, top.id) : top.kind === "group" ? itemAddress(id, "group", top.id)
    : top.kind === "messages" ? `${resourceAddress(id)}?item=view:${MESSAGES}` : resourceAddress(id);
  const unread = threads.counts.inbox?.unread ?? 0;

  const pageOf = ({ kind, id: page }: Page): ReactNode => {
    if (kind === "messages") {
      return <Inbox key={query} threads={threads} place="inbox" query={query} filtered={false} labels={labels} openId={null} source={id} now={now} listRef={listRef} selectedIds={NONE_SELECTED} onOpen={openThread} onSelect={openThread} onMenu={noMenu} />;
    }
    if (kind === "thread") {
      return <ThreadView plain ctx={ctx} resourceId={id} id={page} item={threads.items.find((thread) => thread.id === page)} now={now} labels={labels} folder={undefined} readOnly={false} hint={false}
        onShown={(thread, messageIds) => threads.mark([thread.id], true, messageIds)} onSent={() => void threads.refresh()} onGone={() => { back(); void threads.refresh(); }} />;
    }
    if (!board) return error != null ? <ErrorNote className="comp-task-widget__note" text="This board could not be read." error={error} /> : <Lines />;
    if (kind === "groups") return <GroupsPage board={board} query={typed.groups.trim()} onOpen={openGroup} onTicket={openTicket} />;
    if (kind === "group") return <GroupPage board={board} id={page} onOpen={openTicket} />;
    return <TicketPage ctx={ctx} board={board} id={page} now={now} onOpen={openTicket} />;
  };

  return (
    <PeopleProvider ctx={ctx} account={threads.account}>
      <MentionBoardProvider board={mentions}>
        <section ref={root} className="comp-task-widget" aria-label="Task">
          <header className="comp-task-widget__bar" style={{ height: "var(--toolbar-height)" }}>
            {before ? (
              <button type="button" className="comp-task-widget__back" aria-label={`Back to ${nameOf(before)}`} onClick={back}><ChevronLeft size={18} aria-hidden /><span className="comp-task-widget__cut">{nameOf(before)}</span></button>
            ) : (
              <DropdownMenu onOpenChange={(open) => { if (open) onBoards(); }}>
                <DropdownMenuTrigger asChild>
                  <button type="button" className="comp-task-widget__board" title={chosen.name}><span className="comp-task-widget__cut">{chosen.name}</span><ChevronDown size={14} aria-hidden /></button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="comp-task-widget__menu">
                  {boards.map((one) => (
                    <DropdownMenuItem key={one.id} className="comp-task-widget__menu-item" aria-current={one.id === id ? "true" : undefined} onSelect={() => onBoard(one.id)}>
                      <Check size={14} aria-hidden className={one.id === id ? undefined : "invisible"} /><BoardName board={one} />
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {top.kind === "ticket" && <span className="comp-task-widget__number">{numberOf(top.id)}</span>}
            <button type="button" className="comp-task-widget__tool" title="Open in Task" aria-label="Open in Task" onClick={() => openAt(address)}><ExternalLink size={15} aria-hidden /></button>
          </header>
          {!before && (
            <>
              {/* The app's own tabs, as at the top of its left sidebar. */}
              <div className="comp-task-widget__tabs" style={{ height: "var(--toolbar-height)" }}>
                <SegmentedToggle<Tab> full aria-label="Task" value={tab} onChange={(next) => { setMotion(null); setTab(next); }} options={[
                  { value: "messages", label: <span className="comp-task-widget__tab"><span className="comp-task-widget__cut">Messages</span>{unread > 0 && <span className="comp-task-widget__unread" aria-label={`${unread} unread`}>{unread > 99 ? "99+" : unread}</span>}</span> },
                  { value: "groups", label: "Groups" },
                ]} />
              </div>
              <div className="comp-task-widget__search" style={{ height: "var(--toolbar-height)" }}>
                <SearchInput key={tab} size="sm" containerClassName="comp-task-messages__search" className="comp-task-messages__search-input" placeholder={tab === "messages" ? "Search messages" : "Search groups and tickets"} aria-label={tab === "messages" ? "Search messages" : "Search groups and tickets"}
                  value={typed[tab]} onChange={(event) => setTyped({ ...typed, [tab]: event.target.value })} onClear={() => setTyped({ ...typed, [tab]: "" })}
                  onKeyDown={(event) => { if (event.key === "Escape" && typed[tab]) { event.preventDefault(); setTyped({ ...typed, [tab]: "" }); } }} />
                {tab === "messages" && ctx.sdk.ui?.openAppletModal && <button type="button" className="comp-task-widget__tool" title="New message" aria-label="New message" onClick={() => openNewMessage(ctx)}><SquarePen size={15} aria-hidden /></button>}
              </div>
            </>
          )}
          {/* What lies under the shown page stays there, with its place in the list. */}
          <div className="comp-task-widget__pages">
            {TABS.flatMap((one) => stacks[one].map((page, i) => {
              const shown = one === tab && i === stacks[one].length - 1;
              return (
                <div key={`${one}:${i}:${page.id}`} className={`comp-task-widget__page${shown ? ` comp-task-widget__page--shown${motion ? ` comp-task-widget__page--${motion}` : ""}` : ""}`} tabIndex={-1} inert={!shown}>
                  {pageOf(page)}
                </div>
              );
            }))}
          </div>
        </section>
      </MentionBoardProvider>
    </PeopleProvider>
  );
}

const NO_LABELS: Label[] = [];
const NONE_SELECTED: ReadonlySet<string> = new Set();
const noMenu = () => {};
