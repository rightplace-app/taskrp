// The Task widget (docs/mockups/task-widget-mockup.html): a global widget of the app's right panel, 180 to 450 px wide. It
// works like a phone: a list, and a press opens the detail over it. Messages and groups of one board, which the person picks.
// The owner changed four things after the mockup (2026-12-27): the app's own tabs, group rows as in the left sidebar, a search
// over both lists, and a new message.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronDown, ChevronLeft, ExternalLink } from "lucide-react";
import { ContextMenu, type ContextMenuState, DropdownMenu, DropdownMenuContent, DropdownMenuTrigger, SearchInput, SegmentedToggle } from "@rightplace/ui";
import { getAppletUiState, setAppletUiState, type AppletCtx } from "@rightplace/applet-sdk/v2";
import { AppletCtxProvider } from "../compat/appletCtx.js";
import type { Label } from "../compat/stageAtoms";
import { setFrameCtx } from "../host-stubs/frame-ctx.js";
import { setTaskCtx } from "../host.js";
import { useBoardValue } from "../lib/boardChanges";
import { ErrorNote } from "../lib/ErrorNote";
import { useItemMenu } from "../lib/itemMenu";
import { newTabOpener } from "../lib/openInNewTab";
import { PeopleProvider } from "../lib/people";
import { ticketLabel } from "../lib/ticketNumber";
import { MentionBoardProvider, type MentionBoard } from "../mentions/mentionBoard";
import { itemAddress, messageAddress, resourceAddress, ticketAddress } from "../mentions/mentionText";
import { call, markMentionsRead, MESSAGES, useMailbox } from "../messages/messagesApi";
import { DECISIONS, decisionListKey, useDecisionCounts } from "../decisions/decisionsApi";
import { DecisionsView } from "../decisions/DecisionsView";
import type { PipelineSummary } from "../pipelines/pipelineTypes";
import { MessagesView } from "../messages/MessagesView";
import { OutcomePicker } from "../pipelines/OutcomePicker";
import { SubtaskPicker } from "../pipelines/SubtaskPicker";
import { EMPTY_GROUPS, listGroups } from "../table/groups";
import "../pages/stages/task-skeleton.css";
import { boardCtx } from "./boardCtx";
import { BoardTree, MenuRow, type BoardChoice } from "./BoardTree";
import { flat, GroupPage, GroupsPage, Lines, Note, TicketPage } from "./BoardPages";
import { isLong, letMenusScroll } from "./drillMenu";
import type { About } from "../messages/messageAbout";
import { NewMessage } from "./NewMessage";
import { useBoard } from "./useBoard";
import { useBoardMenus } from "./useBoardMenus";
import "./task-widget.css";

/** Its id in applet.json. */
export const WIDGET_PATH = "panel/task-widget";
const BOARD_TYPE = "rightplace.task.item";
/** The board the person picked, on this device. */
const BOARD_KEY = "rp:taskWidgetBoard";

type Tab = "messages" | "groups" | "decisions";
/** The messages are one page, whose `id` is the opened thread: the list and the thread are the board's own view. */
interface Page { kind: Tab | "group" | "ticket" | "new"; id: string; /** Of a new message. */ about?: About }
type Stacks = Record<Tab, Page[]>;
const START: Stacks = { messages: [{ kind: "messages", id: "" }], groups: [{ kind: "groups", id: "" }], decisions: [{ kind: "decisions", id: "" }] };
const TABS: readonly Tab[] = ["messages", "groups", "decisions"];
const isNew = (page: Page, id: string) => page.kind === "new" && page.id === id;

/** The boards on this computer. */
async function readBoards({ sdk }: AppletCtx): Promise<BoardChoice[]> {
  const [boards, projects] = await Promise.all([sdk.resources!.listByType(BOARD_TYPE), sdk.projects?.list().catch(() => []) ?? []]);
  const names = new Map(projects.map((project) => [project.id, project.name]));
  return boards.map(({ id, name, projectId }) => ({ id, name, projectId, project: names.get(projectId) ?? null }));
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
    const own = boardCtx(ctx, chosen.id, chosen.projectId);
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
          : <div className="comp-task-widget__list"><BoardTree boards={boards} onBoard={choose} /></div>}
      </div>
    </section>
  );
}

interface BoardWidgetProps { ctx: AppletCtx; board: BoardChoice; boards: readonly BoardChoice[]; onBoard(id: string): void; onBoards(): void }

function BoardWidget({ ctx, board: chosen, boards, onBoard, onBoards }: BoardWidgetProps) {
  const id = chosen.id;
  const { counts, account } = useMailbox(ctx, id);
  const open = useDecisionCounts(ctx, id).open;
  /** The decision a mention opened. */
  const [decision, setDecision] = useState<string | null>(null);
  /** What is searched in the groups. */
  const [typed, setTyped] = useState("");
  const [labels, reloadLabels] = useBoardValue<Label[]>(ctx, id, NO_LABELS, () => call<Label[]>(ctx, "listLabels", {}));
  const [tab, setTab] = useState<Tab>("messages");
  // A tab keeps its place, and Back returns to where the person came from.
  const [stacks, setStacks] = useState<Stacks>(START);
  /** How the shown page came: over the one before it, or from under it. */
  const [motion, setMotion] = useState<"in" | "out" | null>(null);
  const root = useRef<HTMLElement>(null);
  const shownOnce = useRef(new Set<Tab>());
  const stack = stacks[tab], top = stack.at(-1)!, before = top.kind === "messages" && top.id ? START.messages[0] : stack.at(-2);
  // The list of messages needs nothing of the board; an opened one names tickets.
  const { board, error, reads, reload } = useBoard(ctx, top.kind !== "messages" || top.id !== "");
  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const itemMenu = useItemMenu(setMenu);
  useEffect(letMenusScroll, []);
  /** What a ticket could not do. */
  const [problem, setProblem] = useState<string | null>(null);

  const showTab = useCallback((next: Tab) => {
    setMotion(null);
    // As on the board: what waits for an answer comes first, whichever list was left there.
    if (next === "decisions" && open > 0) void setAppletUiState(ctx, decisionListKey(id), "open").catch(() => {});
    setStacks((all) => (next === "decisions" ? { ...all, decisions: START.decisions } : all));
    setTab(next);
  }, [ctx, id, open]);
  const push = useCallback((kind: Page["kind"], pageId: string) => {
    setMotion("in");
    setStacks((all) => ({ ...all, [tab]: [...all[tab], { kind, id: pageId }] }));
  }, [tab]);
  const write = useCallback((about?: About) => {
    const page: Page = { kind: "new", id: about ? `${about.kind}:${about.id}` : "", about };
    setMotion("in");
    setStacks((all) => ({ ...all, [tab]: [...all[tab].filter((one) => !isNew(one, page.id)), page] }));
  }, [tab]);
  /** Wherever it stands: a message can be sent when the person looks at another tab by then. */
  const endNew = useCallback((pageId: string) => {
    setMotion("out");
    setStacks((all) => Object.fromEntries(TABS.map((one) => [one, all[one].filter((page) => !isNew(page, pageId))])) as Stacks);
  }, []);
  const back = useCallback(() => {
    setMotion("out");
    setStacks((all) => (all[tab].length > 1 ? { ...all, [tab]: all[tab].slice(0, -1) } : { ...all, [tab]: START[tab] }));
  }, [tab]);
  const openTicket = useCallback((ticket: string) => { push("ticket", ticket); markMentionsRead(ctx, ticket); }, [push, ctx]);
  /** A ticket that is named somewhere (a message, a decision, another ticket) opens in a tab of its own (owner, 2026-12-28); the rows of the groups open here. */
  const showTicket = useCallback((ticket: string) => { const open = newTabOpener(ctx); if (open) open("task", ticket); else openTicket(ticket); }, [ctx, openTicket]);
  const openGroup = useCallback((group: string) => push("group", group), [push]);
  const openThread = useCallback((thread: string | null) => setStacks((all) => ({ ...all, messages: [{ kind: "messages", id: thread ?? "" }, ...all.messages.slice(1)] })), []);
  const openAt = useCallback((address: string) => { void Promise.resolve(ctx.sdk.openExternal?.(address)).catch((cause) => console.warn("[task] the board did not open:", cause)); }, [ctx]);

  // The keyboard goes on in the page that is shown.
  const depth = stack.length;
  const shownDepth = useRef(depth);
  useEffect(() => {
    if (shownDepth.current === depth) return;
    shownDepth.current = depth;
    const page = root.current?.querySelector<HTMLElement>(".comp-task-widget__page--shown");
    if (page && !page.contains(document.activeElement)) page.focus({ preventScroll: true });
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
    ctx, resourceId: id, projectId: null, tasks: board?.stage.tasks ?? [], groups: board?.groups ?? EMPTY_GROUPS, prefix: board?.stage.ticketPrefix, recent: [], openTicket: showTicket,
    // Pipelines are not in the widget: the board shows them.
    openPlace: (kind, place) => {
      if (kind === "group") openGroup(place);
      else if (kind === "decision") { setDecision(place); showTab("decisions"); }
      else openAt(itemAddress(id, kind, place));
    },
  }), [ctx, id, board, showTicket, openGroup, openAt, showTab]);

  const numberOf = (ticket: string) => ticketLabel(board?.stage.ticketPrefix, board && flat(board.stage.tasks).find((task) => task.id === ticket)?.number) ?? "Ticket";
  const nameOf = ({ kind, id: page }: Page) => kind === "messages" ? (page ? "Message" : "Messages") : kind === "groups" ? "Groups" : kind === "decisions" ? "Decisions" : kind === "new" ? "New message"
    : kind === "ticket" ? numberOf(page) : (board && listGroups(board.groups).find((group) => group.id === page)?.title) ?? "Group";
  const address = top.kind === "ticket" ? ticketAddress(id, top.id) : top.kind === "messages" && top.id ? messageAddress(id, top.id) : top.kind === "group" ? itemAddress(id, "group", top.id)
    : top.kind === "messages" || top.kind === "new" ? `${resourceAddress(id)}?item=view:${MESSAGES}` : top.kind === "decisions" ? `${resourceAddress(id)}?item=view:${DECISIONS}` : resourceAddress(id);
  const menus = useBoardMenus({ ctx, board, labels, reload, reloadLabels, show: setMenu, openTicket, openPipeline: (pipeline) => openAt(itemAddress(id, "pipeline", pipeline)), onError: setProblem, writeAbout: write });
  const unread = counts.inbox?.unread ?? 0;

  // Its cards are read from when it is first looked at.
  shownOnce.current.add(tab);
  const pageOf = ({ kind, id: page, about }: Page): ReactNode => {
    if (kind === "messages") {
      return <MessagesView ctx={ctx} resourceId={id} place="inbox" labels={labels} focus={null} onFocused={nothing} compose={0} opened={{ id: page || null, onChange: openThread }}
        onNewMessage={() => write()} />;
    }
    // Sent, a message from the list is shown; one about an item leaves the person where they were.
    if (kind === "new") return <NewMessage ctx={ctx} about={about} known={board !== null || error != null} onSent={(sent) => { endNew(page); if (!about) openThread(sent); }} onClose={() => endNew(page)} />;
    if (kind === "decisions") return shownOnce.current.has("decisions") && <Decisions ctx={ctx} prefix={board?.stage.ticketPrefix} focusId={decision} onOpenTicket={showTicket} onOpenPipeline={(pipeline) => openAt(itemAddress(id, "pipeline", pipeline))} />;
    if (!board) return error != null ? <ErrorNote className="comp-task-widget__note" text="This board could not be read." error={error} /> : <Lines />;
    if (kind === "groups") return <GroupsPage board={board} query={typed.trim()} onOpen={openGroup} onTicket={openTicket} menus={menus} />;
    if (kind === "group") return <GroupPage board={board} id={page} onOpen={openTicket} menus={menus} />;
    return <TicketPage ctx={ctx} board={board} id={page} labels={labels} version={reads} reload={reload} reloadLabels={reloadLabels} onOpen={showTicket} onMenu={setMenu} onError={setProblem}
      onPipeline={(pipeline) => openAt(itemAddress(id, "pipeline", pipeline))}
      // The archive is a view of the board, not a group.
      onGroup={(group) => (listGroups(board.groups).some((one) => one.id === group) ? openGroup(group) : openAt(`${resourceAddress(id)}?item=view:${group}`))} />;
  };

  return (
    <PeopleProvider ctx={ctx} account={account}>
      <MentionBoardProvider board={mentions}>
        <section ref={root} className="comp-task-widget" aria-label="Task" {...itemMenu}>
          <header className="comp-task-widget__bar" style={{ height: "var(--toolbar-height)" }}>
            {before ? (
              <button type="button" className="comp-task-widget__back" aria-label={`Back to ${nameOf(before)}`} onClick={back}><ChevronLeft size={18} aria-hidden /><span className="comp-task-widget__cut">{nameOf(before)}</span></button>
            ) : (
              <DropdownMenu onOpenChange={(open) => { if (open) onBoards(); }}>
                <DropdownMenuTrigger asChild>
                  <button type="button" className="comp-task-widget__board" title={chosen.name}><span className="comp-task-widget__cut">{chosen.name}</span><ChevronDown size={14} aria-hidden /></button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="comp-task-widget__menu">
                  <BoardTree boards={boards} current={id} onBoard={onBoard} Row={MenuRow} />
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            <button type="button" className="comp-task-widget__tool" title="Open in Task" aria-label="Open in Task" onClick={() => openAt(address)}><ExternalLink size={15} aria-hidden /></button>
          </header>
          {!before && (
            <>
              {/* The app's own tabs, as at the top of its left sidebar. */}
              <div className="comp-task-widget__tabs" style={{ height: "var(--toolbar-height)" }}>
                <SegmentedToggle<Tab> full aria-label="Task" value={tab} onChange={(next) => { setDecision(null); showTab(next); }} options={[
                  { value: "messages", label: <TabLabel text="Messages" count={unread} hint="unread" /> },
                  { value: "groups", label: <TabLabel text="Groups" /> },
                  { value: "decisions", label: <TabLabel text="Decisions" count={open} hint="to answer" /> },
                ]} />
              </div>
              {/* The messages bring their own. */}
              {tab === "groups" && (
                <div className="comp-task-widget__search" style={{ height: "var(--toolbar-height)" }}>
                  <SearchInput size="sm" containerClassName="comp-task-messages__search" className="comp-task-messages__search-input" placeholder="Search groups and tickets" aria-label="Search groups and tickets"
                    value={typed} onChange={(event) => setTyped(event.target.value)} onClear={() => setTyped("")}
                    onKeyDown={(event) => { if (event.key === "Escape" && typed) { event.preventDefault(); setTyped(""); } }} />
                </div>
              )}
            </>
          )}
          {problem && <button type="button" className="comp-task-widget__problem" role="alert" title="Close" onClick={() => setProblem(null)}>{problem}</button>}
          {/* What lies under the shown page stays there, with its place in the list. */}
          <div className="comp-task-widget__pages">
            {TABS.flatMap((one) => stacks[one].map((page, i) => {
              const shown = one === tab && i === stacks[one].length - 1;
              return (
                <div key={`${one}:${i}:${page.kind === "messages" ? "" : page.id}`} className={`comp-task-widget__page${shown ? ` comp-task-widget__page--shown${motion ? ` comp-task-widget__page--${motion}` : ""}` : ""}`} tabIndex={-1} inert={!shown}>
                  {pageOf(page)}
                </div>
              );
            }))}
          </div>
          <ContextMenu state={menu} onClose={() => setMenu(null)} keyboard className={`comp-task-widget__context${menu && isLong(menu) ? " comp-task-widget__context--long" : ""}`} />
          {menus.windows}
          <OutcomePicker />
          <SubtaskPicker />
        </section>
      </MentionBoardProvider>
    </PeopleProvider>
  );
}

const NO_LABELS: Label[] = [];
const nothing = () => {};

/** `count`: what waits for the person there. */
const TabLabel = ({ text, count = 0, hint }: { text: string; count?: number; hint?: string }) => (
  <span className="comp-task-widget__tab"><span className="comp-task-widget__cut">{text}</span>{count > 0 && <span className="comp-task-widget__unread" aria-label={`${count} ${hint}`}>{count > 99 ? "99+" : count}</span>}</span>
);

/** The board's own Decisions view, with the names of the pipelines its decisions stand in. */
function Decisions({ ctx, prefix, focusId, onOpenTicket, onOpenPipeline }: { ctx: AppletCtx; prefix?: string | null; focusId: string | null; onOpenTicket(id: string): void; onOpenPipeline(id: string): void }) {
  const [pipelines] = useBoardValue<PipelineSummary[]>(ctx, ctx.resourceId, NO_PIPELINES, () => call(ctx, "listPipelines", {}));
  const titles = useMemo(() => new Map(pipelines.map(({ id, title }) => [id, title])), [pipelines]);
  return <DecisionsView ctx={ctx} resourceId={ctx.resourceId} ticketPrefix={prefix} pipelineTitles={titles} focusId={focusId} onOpenTicket={onOpenTicket} onOpenPipeline={onOpenPipeline} />;
}
const NO_PIPELINES: PipelineSummary[] = [];
