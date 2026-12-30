// The Messages view (docs/messages-design.md): an inbox. The list is a column of the page on the left (the owner's choice for
// this page), the opened thread on the right; a narrow pane shows one of them. Folders, Sent and Archive are rows of the
// board's sidebar.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type RefObject } from "react";
import { newTabItem } from "../lib/openInNewTab";
import { Archive, ArrowLeft, Bookmark, Check, FolderInput, Folders, Inbox as InboxIcon, ListFilter, Mail, MailOpen, Pencil, SquarePen, SquarePlus, Tag, Trash2 } from "lucide-react";
import { Button, ContextMenu, ResizeHandle, SearchInput, useConfirm, useResize, type ContextMenuItem, type ContextMenuState } from "@rightplace/ui";
import { useAppletUiState } from "@rightplace/applet-sdk/v2";
import type { Label } from "../compat/stageAtoms";
import { CopyContextIcon } from "../compat/CopyContextIcon";
import { escapeHtml, renderCommentMarkdown } from "../lib/commentMarkdown";
import { useMentionBoard } from "../mentions/mentionBoard";
import { messageAddress } from "../mentions/mentionText";
import type { Forwarded } from "./forward";
import { wordsOf } from "./MessageActions";
import { useContextRecipes, useCopyContext } from "../compat/copyContext";
import { confirmMessagesDelete } from "../table/confirmDelete";
import { holdMessages } from "./holdMessages";
import { hasSelectionModifier, useTaskSelection } from "../table/taskSelection";
import { useNow } from "../feed/FeedRow";
import { useSmoothMoves } from "../lib/smoothMoves";
import { agentName, usePeople, useWho } from "../lib/people";
import { isReadOnly } from "../lib/readOnly";
import { ActorIcon } from "./ActorIcon";
import { Waiting } from "./Waiting";
import { Ago } from "./Ago";
import { FolderNameModal } from "./FolderNameModal";
import { MessageComposer, type Continued } from "./MessageComposer";
import { MessageSelectionBar, type ThreadActions } from "./MessageSelectionBar";
import { MessagesSkeleton } from "./MessagesSkeleton";
import { ThreadView } from "./ThreadView";
import { isFolder, isOwn, partyKey, refusal, saveFolder, ticketFrom, useThreads, withReading, type Folder, type Message, type Reading, type ThreadItem, type ThreadsState } from "./messagesApi";
import { toWhom } from "./messageText";
import "./messages.css";
import "./message-importance.css";

export interface MessagesViewProps {
  ctx: unknown;
  resourceId: string | null | undefined;
  /** What the sidebar's row shows: "inbox", "sent", "archive" or a folder's id. */
  place: string;
  /** The board's labels, which tickets and messages share. */
  labels: readonly Label[];
  /** A thread a link opens, once: then `onFocused`. */
  focus: { id: string } | null;
  onFocused(): void;
  /** Counts up when "New message" is chosen in the sidebar. */
  compose: number;
  /** Where the page around it keeps the opened thread and has the way back to the list, as the widget does. */
  opened?: { id: string | null; onChange(id: string | null): void };
  /** A new message is written in a window of its own. */
  onNewMessage?: () => void;
}

/** Up to this wide the list and the thread take turns. */
const NARROW_PX = 640;
/** Read the next page this far before the end of the list. */
const LOAD_AHEAD_PX = 400;
/** Typing rests this long before it is searched. */
const SEARCH_MS = 200;
/** The list column: its width at first, and what it and the thread keep at least. */
const LIST_PX = 320;
const LIST_MIN_PX = 200;
const READER_MIN_PX = 320;
/** The rows' context anchor (rule 32). */
const ITEM_TYPE = "task.message";

export function MessagesView({ ctx, resourceId, place, labels, focus, onFocused, compose, opened, onNewMessage }: MessagesViewProps) {
  const [typed, setTyped] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const next = typed.trim();
    const timer = setTimeout(() => setQuery(next), next ? SEARCH_MS : 0);
    return () => clearTimeout(timer);
  }, [typed]);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [importantOnly, setImportantOnly] = useState(false);
  const [labelId, setLabelId] = useState<string | null>(null);
  const threads = useThreads(ctx, resourceId, { place, query, unread: unreadOnly, important: importantOnly, label: labelId });
  const readOnly = isReadOnly(ctx);
  const [ownOpenId, setOwnOpenId] = useAppletUiState<string | null>(ctx as never, `rp:taskMessageOpen:${resourceId ?? ""}`, null);
  const openId = opened ? opened.id : ownOpenId, setOpenId = opened?.onChange ?? setOwnOpenId;
  const [newMessage, setNewMessage] = useState(false);
  /** The message that is sent on to somebody else. */
  const [forwarded, setForwarded] = useState<Forwarded | null>(null);
  /** The thread that goes on in a new one, with more people. */
  const [continued, setContinued] = useState<Continued | null>(null);
  const writing = newMessage || forwarded !== null || continued !== null;
  const setWriting = useCallback((on: boolean) => { setNewMessage(on); setForwarded(null); setContinued(null); }, []);
  // Back to the list ends a message that is sent on, too.
  useEffect(() => { if (opened && opened.id === null) setWriting(false); }, [opened?.id, setWriting]);
  const asked = useRef(compose);
  useEffect(() => { if (compose !== asked.current) { asked.current = compose; setWriting(true); } }, [compose]);
  useEffect(() => {
    if (!focus) return;
    setWriting(false);
    setOpenId(focus.id);
    onFocused();
  }, [focus, onFocused, setOpenId]);
  const root = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => { if (el.clientWidth > 0) setWidth(el.clientWidth); };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const narrow = width > 0 && width <= NARROW_PX;
  /** The person knows what a folder for everybody does with a conversation: said once. */
  const [toldShared, setToldShared] = useAppletUiState<boolean>(ctx as never, `rp:taskSharedFolderTold:${resourceId ?? ""}`, false);
  const [savedWidth, saveWidth] = useAppletUiState<number>(ctx as never, `rp:taskMessagesList:${resourceId ?? ""}`, LIST_PX);
  const max = Math.max(LIST_MIN_PX, (width || 1000) - READER_MIN_PX);
  const { size, isResizing, handleProps } = useResize({ size: savedWidth, defaultSize: LIST_PX, min: LIST_MIN_PX, max, edge: "right", onResizeEnd: saveWidth });
  const byKey = (event: KeyboardEvent) => {
    const step = event.shiftKey ? 32 : 8;
    const next = { ArrowLeft: size - step, ArrowRight: size + step, Home: LIST_MIN_PX, End: max }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    saveWidth(Math.min(max, Math.max(LIST_MIN_PX, next)));
  };
  const { items: found, folders, mark, move, label, flag, remove } = threads;
  // Under Unread the thread that is read stays in the list: it is read by being opened. Without the filter one that leaves was
  // put somewhere else.
  const [reading, setReading] = useState<Reading | null>(null);
  const openFound = found.find((thread) => thread.id === openId);
  // On the way to another place the list is still that of the one before.
  const before = useRef<{ place: string; found: readonly ThreadItem[] | null }>({ place, found: null });
  useEffect(() => {
    if (before.current.place !== place) before.current = { place, found };
    if (openFound && found !== before.current.found) setReading((now) => (now?.thread === openFound && now.place === place ? now : { thread: openFound, place }));
  }, [openFound, found, place]);
  const items = useMemo(() => (query || !unreadOnly ? found : withReading(found, reading, place, openId)), [found, reading, place, openId, query, unreadOnly]);
  const { ids: selectedIds, rootRef: listRef, click: clickSelect, replace: replaceSelection, clear: clearSelection, keepOnly } = useTaskSelection(openId, ITEM_TYPE);
  // Only what the list still shows stays selected (a search, a delete here or on another device).
  useEffect(() => { keepOnly(new Set(items.map((thread) => thread.id))); }, [items, keepOnly]);
  const selected = useMemo(() => items.filter((thread) => selectedIds.has(thread.id)), [items, selectedIds]);
  const open = useCallback((thread: ThreadItem) => { clearSelection(); setWriting(false); setOpenId(thread.id); }, [clearSelection, setOpenId]);
  const markShown = useCallback((thread: ThreadItem, messageIds: string[]) => mark([thread.id], true, messageIds), [mark]);
  const confirm = useConfirm();
  const { copyMessages, copyMessage } = useCopyContext();
  /** The threads a new folder is made for. */
  const [folderFor, setFolderFor] = useState<readonly string[] | null>(null);
  const actions = useMemo<ThreadActions & { label(threads: readonly ThreadItem[], id: string, on: boolean): void; newFolder(threads: readonly ThreadItem[]): void; flag(threads: readonly ThreadItem[], important: boolean): void }>(() => {
    const ids = (some: readonly ThreadItem[]) => some.map((thread) => thread.id);
    // An opened thread counts as read, so one that is to stay unread is closed; so is one that leaves the list.
    const close = (some: readonly ThreadItem[]) => { if (openId && ids(some).includes(openId)) setOpenId(null); };
    return {
      mark: (some, read) => { if (!read) close(some); mark(ids(some), read); },
      move: async (some, filing) => {
        const into = "to" in filing ? [filing.to] : filing.add ?? [];
        const shared = folders.find((folder) => folder.shared && into.includes(folder.id));
        if (shared && !toldShared) {
          const ok = await confirm({ title: `Put into “${shared.name}” for everyone?`, description: "Everyone on this board can read the whole conversation there, also those it was not sent to.", confirmLabel: "Put in folder", cancelLabel: "Cancel" });
          if (!ok) return;
          setToldShared(true);
        }
        if ("to" in filing && filing.to === "archive") close(some);
        setReading(null);
        move(ids(some), filing);
      },
      label: (some, id, on) => label(ids(some), id, on),
      flag: (some, important) => flag(ids(some), important),
      newFolder: (some) => setFolderFor(ids(some)),
      copy: (some) => void copyMessages(some.map(({ id, title }) => ({ id, title: title ?? "Message" }))),
      remove: async (some) => {
        const hold = holdMessages(ctx, { threadIds: ids(some) });
        if (!(await confirmMessagesDelete(confirm, some.map((thread) => thread.title ?? "Message")))) return hold.letGo();
        hold.end();
        close(some);
        remove(ids(some));
      },
    };
  }, [openId, setOpenId, mark, move, label, flag, remove, copyMessages, confirm, folders, toldShared, setToldShared, ctx]);
  const who = useWho();
  const forward = useCallback((message: Message, title: string) => {
    clearSelection();
    setForwarded({ id: message.id, title, message, from: message.own ? "you" : who({ author: message.sender.name, actor: message.sender }) });
  }, [clearSelection, who]);
  const goOn = useCallback((from: Continued) => { clearSelection(); setContinued(from); }, [clearSelection]);
  const openThread = useCallback((id: string) => { clearSelection(); setWriting(false); setOpenId(id); }, [clearSelection, setWriting, setOpenId]);
  const archiveOne = useCallback((thread: ThreadItem) => actions.move([thread], { to: "archive" }), [actions]);
  const board = useMentionBoard();
  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const messageMenu = useCallback((thread: ThreadItem, message: Message, event: MouseEvent) => {
    const at = event.currentTarget.getBoundingClientRect();
    const title = thread.title ?? "Message";
    const ticket = async () => {
      const words = wordsOf(message).split("\n").map((line) => line.replace(/^[#>\-*\s|]+/, "").trim()).find(Boolean) ?? title;
      const from = `<p><a href="${messageAddress(resourceId ?? "", message.id)}">From a message in “${escapeHtml(title)}”</a></p>`;
      const text = message.format === "html" ? wordsOf(message).split("\n").filter(Boolean).map((line) => `<p>${escapeHtml(line)}</p>`).join("") : renderCommentMarkdown(message.body);
      try {
        const id = await ticketFrom(ctx, words.length > 120 ? `${words.slice(0, 119).trimEnd()}…` : words, text + from);
        board?.openTicket(id);
      } catch (cause) {
        await confirm({ title: "Couldn't create the ticket", description: refusal(cause, "Try again."), confirmLabel: "OK", cancelLabel: "Close" });
      }
    };
    setMenu({ x: at.left, y: at.bottom + 4, items: [
      { label: "Create ticket", icon: SquarePlus, onAction: () => void ticket() },
      { label: "Copy context", icon: CopyContextIcon, onAction: () => void copyMessage({ id: message.id, title }) },
      ...(isOwn(thread) ? [] : [{ label: "Mark as unread", icon: Mail, onAction: () => actions.mark([thread], false) }]),
    ] });
  }, [ctx, resourceId, board, confirm, copyMessage, actions]);
  const showMenu = (about: readonly ThreadItem[], event: MouseEvent, only?: "move", onRename?: () => void) => {
    event.preventDefault();
    const all = menuItems(about, { newTab: (id) => newTabItem(ctx, "message", id), actions, folders, labels, readOnly, onRename });
    setMenu({ x: event.clientX, y: event.clientY, items: only ? all.find((item) => item.label === "Move to")?.children ?? [] : all });
  };
  /** Cmd/Ctrl+A, and Shift with an arrow key from the row that has the focus. */
  const selectByKey = useCallback((from: string, to?: string) => {
    if (!to) return replaceSelection(new Set(items.map((thread) => thread.id)));
    if (!selectedIds.has(from)) replaceSelection(new Set([from]));
    clickSelect(to, { shiftKey: true });
  }, [items, selectedIds, replaceSelection, clickSelect]);
  /** On a selected row the menu is about the whole selection, on any other about that row. */
  const openMenu = (thread: ThreadItem, event: MouseEvent) => {
    const about = selectedIds.has(thread.id) ? selected : [thread];
    if (about !== selected) clearSelection();
    showMenu(about, event);
  };
  const select = (thread: ThreadItem, event: MouseEvent, box: boolean) => {
    if (!box || event.shiftKey) return clickSelect(thread.id, event);
    const next = new Set(selectedIds);
    if (!next.delete(thread.id)) next.add(thread.id);
    replaceSelection(next);
  };
  const filtered = unreadOnly || importantOnly || labelId !== null;
  const filterMenu = (event: MouseEvent) => {
    const item = (text: string, checked: boolean, onAction: () => void): ContextMenuItem => ({ label: text, checked, onAction });
    const at = event.currentTarget.getBoundingClientRect();
    setMenu({ x: at.left, y: at.bottom + 4, items: [
      item("All", !filtered, () => { setUnreadOnly(false); setImportantOnly(false); setLabelId(null); }),
      item("Unread", unreadOnly, () => setUnreadOnly(!unreadOnly)),
      item("Important", importantOnly, () => setImportantOnly(!importantOnly)),
      ...(labels.length > 0 ? [separator] : []),
      ...labels.map((one) => item(one.name, labelId === one.id, () => setLabelId(labelId === one.id ? null : one.id))),
    ] });
  };
  const showList = !(narrow && (openId || writing));
  // As the board says it, or not at all: the thread reads itself again then.
  const openItem = openFound;
  // One clock for the list and the thread: they never say different things about one message.
  const now = useNow();

  return (
    <div ref={root} className={`comp-task-messages${narrow ? " comp-task-messages--narrow" : ""}${isResizing ? " comp-task-messages--resizing" : ""}`} data-rp-type="task.messages">
      {showList && (
        <section className="comp-task-messages__inbox" style={narrow ? undefined : { width: size }} aria-label="Messages">
          <header className="comp-task-messages__toolbar" style={{ height: "var(--toolbar-height)" }}>
            <SearchInput size="sm" containerClassName="comp-task-messages__search" className="comp-task-messages__search-input" placeholder="Search messages" aria-label="Search messages"
              value={typed} onChange={(event) => setTyped(event.target.value)} onClear={() => setTyped("")}
              onKeyDown={(event) => { if (event.key === "Escape" && typed) { event.preventDefault(); setTyped(""); } }} />
            <button type="button" className={`comp-task-messages__tool${filtered ? " comp-task-messages__tool--on" : ""}`} title="Filter" aria-label="Filter" aria-pressed={filtered} onClick={filterMenu}><ListFilter size={15} aria-hidden /></button>
            {!readOnly && <button type="button" className="comp-task-messages__tool" title="New message" aria-label="New message" onClick={onNewMessage ?? (() => setWriting(true))}><SquarePen size={15} aria-hidden /></button>}
          </header>
          <Inbox key={`${place}:${query}`} threads={threads} items={items} place={place} query={query} filtered={filtered} labels={labels} openId={writing ? null : openId} source={resourceId} now={now} listRef={listRef} selectedIds={selectedIds} onOpen={open} onSelect={select} onSelectByKey={selectByKey} onMenu={openMenu} />
          {selected.length > 0 && <MessageSelectionBar selected={selected} actions={actions} readOnly={readOnly} onMove={(event) => showMenu(selected, event, "move")} onClear={clearSelection} />}
          {!narrow && (
            <ResizeHandle edge="right" {...handleProps} className="comp-task-messages__divider" title="Drag to resize, double-click to reset" onDoubleClick={() => saveWidth(LIST_PX)}
              role="separator" tabIndex={0} aria-label="List width" aria-orientation="vertical" aria-valuemin={LIST_MIN_PX} aria-valuemax={max} aria-valuenow={size} onKeyDown={byKey} />
          )}
        </section>
      )}
      {writing ? (
        <section key={forwarded?.id ?? continued?.id ?? "new"} className="comp-task-messages__reader" aria-label={forwarded ? "Forward message" : "New message"}>
          {narrow && <header className="comp-task-messages__toolbar" style={{ height: "var(--toolbar-height)" }}><Button variant="ghost" size="sm" className="comp-task-messages__back" onClick={() => setWriting(false)}><ArrowLeft aria-hidden />Messages</Button></header>}
          <div className="comp-task-messages__scroll">
            <div className="comp-task-messages__new">
              <MessageComposer ctx={ctx} resourceId={resourceId} forwarded={forwarded ?? undefined} continued={continued ?? undefined} onSent={(threadId) => { setWriting(false); setOpenId(threadId); void threads.refresh(); }} onClose={narrow ? undefined : () => setWriting(false)} />
            </div>
          </div>
        </section>
      ) : (!narrow || openId) && (
        <ThreadView key={openId} ctx={ctx} resourceId={resourceId} id={openId} item={openItem} now={now} labels={labels} folder={openItem && openItem.place !== "archive" ? folders.filter((folder) => openItem.folders.includes(folder.id)).map((folder) => folder.name).join(", ") || undefined : undefined} readOnly={readOnly} hint={items.length > 0}
          onShown={markShown} onMenu={(thread, event, onRename) => showMenu([thread], event, undefined, onRename)} onSent={() => void threads.refresh()} onGone={() => { setOpenId(null); void threads.refresh(); }} onForward={forward} onContinue={goOn} onOpenThread={openThread} onArchive={archiveOne} onMessageMenu={messageMenu} narrow={narrow} onBack={narrow && !opened ? () => setOpenId(null) : undefined} />
      )}
      <ContextMenu state={menu} onClose={() => setMenu(null)} keyboard />
      <FolderNameModal open={folderFor !== null} onClose={() => setFolderFor(null)} onSave={async (name, shared) => {
        const { id } = await saveFolder(ctx, name, undefined, shared);
        if (folderFor && folderFor.length > 0) move(folderFor, { to: id });
      }} />
    </div>
  );
}

const separator: ContextMenuItem = { label: "", separator: true, onAction: () => {} };

interface MenuContext {
  actions: ThreadActions & { label(threads: readonly ThreadItem[], id: string, on: boolean): void; newFolder(threads: readonly ThreadItem[]): void; flag(threads: readonly ThreadItem[], important: boolean): void };
  folders: readonly Folder[];
  labels: readonly Label[];
  readOnly: boolean;
  newTab(id: string): ContextMenuItem[];
  /** The menu of the opened thread: its title becomes a field. */
  onRename?: () => void;
}

function menuItems(threads: readonly ThreadItem[], { newTab, actions, folders: all, labels, readOnly, onRename }: MenuContext): ContextMenuItem[] {
  // A conversation of others that a link opened is not the person's to show to everybody.
  const folders = threads.some((thread) => thread.place === null) ? all.filter((folder) => !folder.shared) : all;
  const item = (text: string, icon: ContextMenuItem["icon"], onAction: () => void, more?: Partial<ContextMenuItem>): ContextMenuItem => ({ label: text, icon, onAction, ...more });
  const allIn = (place: string) => threads.every((thread) => thread.place === place);
  const allOnlyIn = (folder: string) => threads.every((thread) => thread.place === folder && thread.folders.length === 1);
  // What others wrote can be unread, and be in the inbox; a thread with only one's own messages cannot.
  const others = threads.filter((thread) => !isOwn(thread));
  // One's own can have been marked by a filter.
  const markable = threads.filter((thread) => !isOwn(thread) || thread.important);
  return [
    ...(threads.length === 1 ? newTab(threads[0].id) : []),
    ...(onRename ? [item("Edit title", Pencil, onRename)] : []),
    ...(threads.some((thread) => thread.unread > 0) ? [item("Mark as read", MailOpen, () => actions.mark(threads, true))] : []),
    ...(others.some((thread) => thread.unread === 0) ? [item("Mark as unread", Mail, () => actions.mark(threads, false))] : []),
    ...(readOnly || markable.length === 0 ? [] : [markable.every((thread) => thread.important)
      ? item("Mark as not important", Bookmark, () => actions.flag(markable, false)) : item("Mark as important", Bookmark, () => actions.flag(markable, true))]),
    ...(readOnly ? [] : [
      ...(allIn("archive") ? [item("Unarchive", InboxIcon, () => actions.move(threads, { to: "unarchive" }))] : [item("Archive", Archive, () => actions.move(threads, { to: "archive" }))]),
      item("Move to", FolderInput, () => {}, { children: [
        ...(allIn("inbox") || others.length === 0 ? [] : [item("Inbox", undefined, () => actions.move(threads, { to: "inbox" }))]),
        ...folders.filter((folder) => !allOnlyIn(folder.id)).map((folder) => item(folder.name, undefined, () => actions.move(threads, { to: folder.id }))),
        item("New folder…", undefined, () => actions.newFolder(threads)),
      ] }),
      // As labels: a thread can be in several.
      ...(folders.length > 0 ? [item("Folders", Folders, () => {}, { children: folders.map((folder) => {
        const on = threads.every((thread) => thread.folders.includes(folder.id));
        return item(folder.name, undefined, () => actions.move(threads, on ? { remove: [folder.id] } : { add: [folder.id] }), { checked: on });
      }) })] : []),
      ...(labels.length > 0 ? [item("Labels", Tag, () => {}, { children: labels.map((label) => {
        const on = threads.every((thread) => thread.labels.includes(label.id));
        return item(label.name, undefined, () => actions.label(threads, label.id, !on), { checked: on, color: label.color });
      }) })] : []),
    ]),
    item("Copy context", CopyContextIcon, () => actions.copy(threads)),
    ...(readOnly ? [] : [separator, item(threads.length === 1 ? "Delete" : `Delete ${threads.length} messages`, Trash2, () => actions.remove(threads), { danger: true })]),
  ];
}

interface RowActions {
  onOpen(thread: ThreadItem): void;
  /** A click that selects; `box`: on the row's checkbox. */
  onSelect(thread: ThreadItem, event: MouseEvent, box: boolean): void;
  onMenu(thread: ThreadItem, event: MouseEvent): void;
}

interface InboxProps extends RowActions {
  threads: ThreadsState;
  /** What the list shows: what was read of it, and the thread that is being read. */
  items: readonly ThreadItem[];
  /** All of them, or those between the last one that was picked and `to`. */
  onSelectByKey(from: string, to?: string): void;
  place: string;
  query: string;
  filtered: boolean;
  labels: readonly Label[];
  openId: string | null;
  source?: string | null;
  now: number;
  listRef: RefObject<HTMLDivElement | null>;
  selectedIds: ReadonlySet<string>;
}

/** What an empty list says. */
function emptyText(place: string, narrowed: boolean): [string, string?] {
  if (narrowed) return ["Nothing found"];
  if (place === "sent") return ["Nothing sent yet"];
  if (place === "archive") return ["Nothing in the archive", "An archived message leaves the inbox and comes back when it is answered."];
  if (isFolder(place)) return ["This folder is empty", "Move a message here with a right click on it, or give the folder a filter: right-click it in the sidebar."];
  return ["No messages", "What your agents send you shows here. Answer it, and they go on."];
}

function Inbox({ threads, items, onSelectByKey, place, query, filtered, labels, openId, source, now, listRef: scroller, selectedIds, ...actions }: InboxProps) {
  const recipes = useContextRecipes();
  const { loading, error, refused, hasMore, loadMore } = threads;
  const words = useMemo(() => query.split(/\s+/).filter(Boolean), [query]);
  const loadAhead = useCallback(() => {
    const el = scroller.current;
    if (el && hasMore && el.scrollHeight - el.scrollTop - el.clientHeight < LOAD_AHEAD_PX) loadMore();
  }, [scroller, hasMore, loadMore]);
  const slide = useSmoothMoves(scroller, "button.comp-task-messages__row");
  useLayoutEffect(() => slide(), [items, slide]);
  // A short page may not fill the column.
  useLayoutEffect(loadAhead, [loadAhead, items.length]);
  const step = (event: KeyboardEvent) => {
    const row = (event.target as Element).closest<HTMLElement>(".comp-task-messages__row");
    if (row && (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "a") {
      event.preventDefault();
      event.stopPropagation();
      onSelectByKey(row.dataset.rpId!);
      return;
    }
    const next = event.key === "ArrowDown" ? row?.nextElementSibling : event.key === "ArrowUp" ? row?.previousElementSibling : null;
    if (!(next instanceof HTMLButtonElement)) return;
    event.preventDefault();
    next.focus();
    if (event.shiftKey) onSelectByKey(row!.dataset.rpId!, next.dataset.rpId!);
  };
  const [title, text] = emptyText(place, filtered || query !== "");
  return (
    <div ref={scroller} className={`comp-task-messages__list${selectedIds.size > 0 ? " comp-task-messages__list--selecting" : ""}`} onScroll={loadAhead} onKeyDown={step}>
      {error != null && <div className="comp-task-messages__error" role="alert">Messages could not be read.</div>}
      {refused && <div className="comp-task-messages__error" role="alert">{refused === "delete" ? "The messages could not be deleted." : "The change could not be saved."}</div>}
      {loading && <MessagesSkeleton />}
      {!loading && error == null && items.length === 0 && (
        <div className="comp-task-messages__empty">
          <div className="comp-task-messages__empty-title">{title}</div>
          {text && <div className="comp-task-messages__empty-text">{text}</div>}
        </div>
      )}
      {items.map((thread) => (
        <Row key={thread.id} thread={thread} account={threads.account} words={words} labels={labels} open={thread.id === openId} selected={selectedIds.has(thread.id)} now={now} source={source}
          context={recipes.message({ id: thread.id, title: thread.title ?? "Message" })} {...actions} />
      ))}
      {hasMore && <MessagesSkeleton more />}
    </div>
  );
}

/** `text` with the searched words marked. */
function Marked({ text, words }: { text: string; words: readonly string[] }) {
  if (words.length === 0) return text;
  const parts = text.split(new RegExp(`(${words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi"));
  // Every second part is a word that was found.
  return parts.map((part, i) => (i % 2 ? <mark key={i} className="comp-task-messages__mark">{part}</mark> : part));
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

interface RowProps extends RowActions {
  thread: ThreadItem;
  account: string | undefined;
  words: readonly string[];
  labels: readonly Label[];
  open: boolean;
  selected: boolean;
  now: number;
  source?: string | null;
  /** What dropping the row on an agent hands over. */
  context: string;
}

function Row({ thread, account, words, labels, open, selected, now, source, context, onOpen, onSelect, onMenu }: RowProps) {
  const { last, delivery } = thread;
  const answers = thread.count - 1;
  const own = last.sender.kind === "user" && last.sender.accountId === account;
  // In Sent the row is about what the person wrote; what came back is unread in its own place.
  const unread = thread.unread > 0 && !own;
  const title = thread.title ?? "No subject";
  const who = useWho();
  const all = usePeople();
  const names = useMemo(() => new Map([
    ...(last.to ?? []).filter((party) => party.kind === "agent").map((party) => [partyKey(party), agentName(all, party)] as const),
    ...all.people.map(({ accountId, name }) => [partyKey({ kind: "user", accountId }), name] as const),
  ]), [all, last.to]);
  return (
    <button
      type="button"
      className={`comp-task-messages__row${open ? " comp-task-messages__row--open" : ""}${unread ? " comp-task-messages__row--unread" : ""}${selected ? " comp-task-messages__row--selected" : ""}`}
      aria-current={open ? "true" : undefined}
      onClick={(event) => {
        // WebKit on the Mac gives a pressed button no focus, and the arrow keys go on from the row that has it.
        event.currentTarget.focus({ preventScroll: true });
        const box = (event.target as Element).closest(".comp-task-messages__pick") !== null;
        if (box || hasSelectionModifier(event)) onSelect(thread, event, box);
        else onOpen(thread);
      }}
      onContextMenu={(event) => onMenu(thread, event)}
      data-rp-id={thread.id}
      data-rp-type={ITEM_TYPE}
      data-rp-label={title}
      data-rp-source={source ?? undefined}
      data-rp-context={context}
    >
      {unread && <span className="comp-task-messages__dot" role="img" aria-label="Unread" />}
      <span className="comp-task-messages__pick" title="Select">
        <ActorIcon actor={last.sender} size={22} />
        <span className="comp-task-messages__box" role={selected ? "img" : undefined} aria-label={selected ? "Selected" : undefined}>{selected && <Check aria-hidden />}</span>
      </span>
      {answers > 0 && <span className="comp-task-messages__answers" title={answers === 1 ? "1 reply" : `${answers} replies`}>{answers > 999 ? "999+" : answers}</span>}
      <span className="comp-task-messages__from">
        {own ? <Marked text={capital(toWhom({ to: last.to ?? [] }, account, names)) || "You"} words={words} /> : <Marked text={who({ author: last.sender.name, actor: last.sender })} words={words} />}{last.writer && <> · by <Marked text={last.writer.name} words={words} /></>}
      </span>
      <span className="comp-task-messages__time">
        {delivery === "waiting" ? <Waiting since={thread.deliverySince ?? last.sentAt} now={now} /> : delivery && <span className="comp-task-messages__state">Picked up</span>}
        <Ago at={last.sentAt} now={now} />
      </span>
      <span className="comp-task-messages__title">{thread.important && <span className="comp-task-messages__important" role="img" aria-label="Important" title="Important"><Bookmark aria-hidden /></span>}<Marked text={title} words={words} /></span>
      <span className="comp-task-messages__preview">
        {labels.filter((label) => thread.labels.includes(label.id)).map((label) => <i key={label.id} className="comp-task-messages__label" style={{ background: label.color }} title={label.name} />)}
        <Marked text={thread.hit?.excerpt ?? last.preview} words={words} />
      </span>
    </button>
  );
}
