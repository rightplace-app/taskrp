// The Reports view (docs/reports-design.md): an inbox. The list is a column of the page on the left
// (the owner's choice for this page), the opened report on the right; a narrow pane shows one of them.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type RefObject } from "react";
import { ArrowLeft, Check, Mail, MailOpen, Trash2 } from "lucide-react";
import { Button, ContextMenu, ResizeHandle, SearchInput, useConfirm, useResize, type ContextMenuItem, type ContextMenuState } from "@rightplace/ui";
import { useAppletUiState } from "@rightplace/applet-sdk/v2";
import { actorLabel, type TaskActor } from "../lib/taskActivity";
import { agentApp, agentIconSvg } from "../lib/agentIcons";
import { renderCommentMarkdown } from "../lib/commentMarkdown";
import { CopyContextIcon } from "../compat/CopyContextIcon";
import { useContextRecipes, useCopyContext } from "../compat/copyContext";
import { confirmReportsDelete } from "../table/confirmDelete";
import { hasSelectionModifier, useTaskSelection } from "../table/taskSelection";
import { agoLabel } from "../feed/feedText";
import { useNow } from "../feed/FeedRow";
import { ReportHtmlFrame } from "./ReportHtmlFrame";
import { ReportSelectionBar, type ReportActions } from "./ReportSelectionBar";
import { ReportsSkeleton, ReportSkeleton } from "./ReportsSkeleton";
import { isWebAddress } from "./reportHtml";
import { useReport, useReports, type ReportItem, type ReportsState } from "./reportsApi";
import "./reports.css";

export interface ReportsViewProps {
  ctx: unknown;
  resourceId: string | null | undefined;
}

/** Up to this wide the list and the report take turns. */
const NARROW_PX = 640;
/** Read the next page this far before the end of the list. */
const LOAD_AHEAD_PX = 400;
/** Typing rests this long before it is searched. */
const SEARCH_MS = 200;
/** The list column: its width at first, and what it and the report keep at least. */
const LIST_PX = 320;
const LIST_MIN_PX = 200;
const READER_MIN_PX = 320;
/** The rows' context anchor (rule 32). */
const ITEM_TYPE = "task.report";

export function ReportsView({ ctx, resourceId }: ReportsViewProps) {
  const [typed, setTyped] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const next = typed.trim();
    const timer = setTimeout(() => setQuery(next), next ? SEARCH_MS : 0);
    return () => clearTimeout(timer);
  }, [typed]);
  const reports = useReports(ctx, resourceId, query);
  const [openId, setOpenId] = useAppletUiState<string | null>(ctx as never, `rp:taskReportOpen:${resourceId ?? ""}`, null);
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
  const [savedWidth, saveWidth] = useAppletUiState<number>(ctx as never, `rp:taskReportsList:${resourceId ?? ""}`, LIST_PX);
  const max = Math.max(LIST_MIN_PX, (width || 1000) - READER_MIN_PX);
  const { size, isResizing, handleProps } = useResize({ size: savedWidth, defaultSize: LIST_PX, min: LIST_MIN_PX, max, edge: "right", onResizeEnd: saveWidth });
  const byKey = (event: KeyboardEvent) => {
    const step = event.shiftKey ? 32 : 8;
    const next = { ArrowLeft: size - step, ArrowRight: size + step, Home: LIST_MIN_PX, End: max }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    saveWidth(Math.min(max, Math.max(LIST_MIN_PX, next)));
  };
  const { items, mark, remove } = reports;
  const { ids: selectedIds, rootRef: listRef, click: clickSelect, replace: replaceSelection, clear: clearSelection, keepOnly } = useTaskSelection(openId, ITEM_TYPE);
  // Only what the list still shows stays selected (a search, a delete here or on another device).
  useEffect(() => { keepOnly(new Set(items.map((report) => report.id))); }, [items, keepOnly]);
  const selected = useMemo(() => items.filter((report) => selectedIds.has(report.id)), [items, selectedIds]);
  const open = useCallback((report: ReportItem) => { clearSelection(); setOpenId(report.id); }, [clearSelection, setOpenId]);
  const markShown = useCallback((id: string) => mark([id], true), [mark]);
  const confirm = useConfirm();
  const { copyReports } = useCopyContext();
  const actions = useMemo<ReportActions>(() => {
    const ids = (some: readonly ReportItem[]) => some.map((report) => report.id);
    // An opened report counts as read, so one that is to stay unread is closed.
    const close = (some: readonly ReportItem[]) => { if (openId && ids(some).includes(openId)) setOpenId(null); };
    return {
      mark: (some, read) => { if (!read) close(some); mark(ids(some), read); },
      copy: (some) => void copyReports(some),
      remove: async (some) => {
        if (!(await confirmReportsDelete(confirm, some))) return;
        close(some);
        remove(ids(some));
      },
    };
  }, [openId, setOpenId, mark, remove, copyReports, confirm]);
  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  /** On a selected row the menu is about the whole selection, on any other about that row. */
  const openMenu = (report: ReportItem, event: MouseEvent) => {
    event.preventDefault();
    const about = selectedIds.has(report.id) ? selected : [report];
    if (about !== selected) clearSelection();
    setMenu({ x: event.clientX, y: event.clientY, items: menuItems(about, actions) });
  };
  const select = (report: ReportItem, event: MouseEvent, box: boolean) => {
    if (!box || event.shiftKey) return clickSelect(report.id, event);
    const next = new Set(selectedIds);
    if (!next.delete(report.id)) next.add(report.id);
    replaceSelection(next);
  };

  return (
    <div ref={root} className={`comp-task-reports${narrow ? " comp-task-reports--narrow" : ""}${isResizing ? " comp-task-reports--resizing" : ""}`} data-rp-type="task.reports">
      {!(narrow && openId) && (
        <section className="comp-task-reports__inbox" style={narrow ? undefined : { width: size }} aria-label="Reports">
          <header className="comp-task-reports__toolbar" style={{ height: "var(--toolbar-height)" }}>
            <SearchInput size="sm" containerClassName="comp-task-reports__search" className="comp-task-reports__search-input" placeholder="Search reports" aria-label="Search reports"
              value={typed} onChange={(event) => setTyped(event.target.value)} onClear={() => setTyped("")}
              onKeyDown={(event) => { if (event.key === "Escape" && typed) { event.preventDefault(); setTyped(""); } }} />
          </header>
          <Inbox key={query} reports={reports} query={query} openId={openId} source={resourceId} listRef={listRef} selectedIds={selectedIds} onOpen={open} onSelect={select} onMenu={openMenu} />
          {selected.length > 0 && <ReportSelectionBar selected={selected} actions={actions} onClear={clearSelection} />}
          {!narrow && (
            <ResizeHandle edge="right" {...handleProps} className="comp-task-reports__divider" title="Drag to resize, double-click to reset" onDoubleClick={() => saveWidth(LIST_PX)}
              role="separator" tabIndex={0} aria-label="List width" aria-orientation="vertical" aria-valuemin={LIST_MIN_PX} aria-valuemax={max} aria-valuenow={size} onKeyDown={byKey} />
          )}
        </section>
      )}
      {!(narrow && !openId) && (
        <Reader key={openId} ctx={ctx} resourceId={resourceId} id={openId} item={reports.items.find((r) => r.id === openId)} hint={reports.total > 0}
          onShown={markShown} onBack={narrow ? () => setOpenId(null) : undefined} />
      )}
      <ContextMenu state={menu} onClose={() => setMenu(null)} keyboard />
    </div>
  );
}

function menuItems(reports: readonly ReportItem[], actions: ReportActions): ContextMenuItem[] {
  const item = (label: string, icon: ContextMenuItem["icon"], onAction: () => void, more?: Partial<ContextMenuItem>): ContextMenuItem => ({ label, icon, onAction, ...more });
  return [
    ...(reports.some((report) => report.readAt === null) ? [item("Mark as read", MailOpen, () => actions.mark(reports, true))] : []),
    ...(reports.some((report) => report.readAt !== null) ? [item("Mark as unread", Mail, () => actions.mark(reports, false))] : []),
    item("Copy context", CopyContextIcon, () => actions.copy(reports)),
    item("", undefined, () => {}, { separator: true }),
    item(reports.length === 1 ? "Delete" : `Delete ${reports.length} reports`, Trash2, () => actions.remove(reports), { danger: true }),
  ];
}

interface RowActions {
  onOpen(report: ReportItem): void;
  /** A click that selects; `box`: on the row's checkbox. */
  onSelect(report: ReportItem, event: MouseEvent, box: boolean): void;
  onMenu(report: ReportItem, event: MouseEvent): void;
}

interface InboxProps extends RowActions {
  reports: ReportsState;
  query: string;
  openId: string | null;
  source?: string | null;
  listRef: RefObject<HTMLDivElement | null>;
  selectedIds: ReadonlySet<string>;
}

function Inbox({ reports, query, openId, source, listRef: scroller, selectedIds, ...actions }: InboxProps) {
  const now = useNow();
  const recipes = useContextRecipes();
  const { items, total, loading, error, refused, hasMore, loadMore } = reports;
  const words = useMemo(() => query.split(/\s+/).filter(Boolean), [query]);
  const loadAhead = useCallback(() => {
    const el = scroller.current;
    if (el && hasMore && el.scrollHeight - el.scrollTop - el.clientHeight < LOAD_AHEAD_PX) loadMore();
  }, [scroller, hasMore, loadMore]);
  // A short page may not fill the column.
  useLayoutEffect(loadAhead, [loadAhead, items.length]);
  const step = (event: KeyboardEvent) => {
    const row = (event.target as Element).closest(".comp-task-reports__row");
    const next = event.key === "ArrowDown" ? row?.nextElementSibling : event.key === "ArrowUp" ? row?.previousElementSibling : null;
    if (!(next instanceof HTMLButtonElement)) return;
    event.preventDefault();
    next.focus();
  };
  return (
    <div ref={scroller} className={`comp-task-reports__list${selectedIds.size > 0 ? " comp-task-reports__list--selecting" : ""}`} onScroll={loadAhead} onKeyDown={step}>
      {error != null && <div className="comp-task-reports__error" role="alert">Reports could not be read.</div>}
      {refused && <div className="comp-task-reports__error" role="alert">{refused === "delete" ? "The reports could not be deleted." : "The change could not be saved."}</div>}
      {loading && <ReportsSkeleton />}
      {!loading && error == null && items.length === 0 && (
        <div className="comp-task-reports__empty">
          <div className="comp-task-reports__empty-title">{total === 0 ? "No reports yet" : "Nothing found"}</div>
          {total === 0 && <div className="comp-task-reports__empty-text">Reports your agents send show here.</div>}
        </div>
      )}
      {items.map((report) => (
        <Row key={report.id} report={report} words={words} open={report.id === openId} selected={selectedIds.has(report.id)} now={now} source={source} context={recipes.report(report)} {...actions} />
      ))}
      {hasMore && <ReportsSkeleton more />}
    </div>
  );
}

/** `text` with the searched words marked. */
function Marked({ text, words }: { text: string; words: readonly string[] }) {
  if (words.length === 0) return text;
  const parts = text.split(new RegExp(`(${words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi"));
  // Every second part is a word that was found.
  return parts.map((part, i) => (i % 2 ? <mark key={i} className="comp-task-reports__mark">{part}</mark> : part));
}

interface RowProps extends RowActions {
  report: ReportItem;
  words: readonly string[];
  open: boolean;
  selected: boolean;
  now: number;
  source?: string | null;
  /** What dropping the row on an agent hands over. */
  context: string;
}

function Row({ report, words, open, selected, now, source, context, onOpen, onSelect, onMenu }: RowProps) {
  const unread = report.readAt === null;
  return (
    <button
      type="button"
      className={`comp-task-reports__row${open ? " comp-task-reports__row--open" : ""}${unread ? " comp-task-reports__row--unread" : ""}${selected ? " comp-task-reports__row--selected" : ""}`}
      aria-current={open ? "true" : undefined}
      onClick={(event) => {
        const box = (event.target as Element).closest(".comp-task-reports__pick") !== null;
        if (box || hasSelectionModifier(event)) onSelect(report, event, box);
        else onOpen(report);
      }}
      onContextMenu={(event) => onMenu(report, event)}
      data-rp-id={report.id}
      data-rp-type={ITEM_TYPE}
      data-rp-label={report.title}
      data-rp-source={source ?? undefined}
      data-rp-context={context}
    >
      {unread && <span className="comp-task-reports__dot" role="img" aria-label="Unread" />}
      <span className="comp-task-reports__pick" title="Select">
        <Avatar actor={report.sender} />
        <span className="comp-task-reports__box" role={selected ? "img" : undefined} aria-label={selected ? "Selected" : undefined}>{selected && <Check aria-hidden />}</span>
      </span>
      <span className="comp-task-reports__from">
        <Marked text={nameOf(report.sender)} words={words} />{report.writer && <> · by <Marked text={report.writer.name} words={words} /></>}
      </span>
      <time className="comp-task-reports__time" dateTime={new Date(report.sentAt).toISOString()} title={fullTime(report.sentAt)}>{agoLabel(report.sentAt, now)}</time>
      <span className="comp-task-reports__title"><Marked text={report.title} words={words} /></span>
      <span className="comp-task-reports__preview"><Marked text={report.excerpt ?? report.preview} words={words} /></span>
    </button>
  );
}

const nameOf = (actor: TaskActor) => actorLabel({ author: actor.name, actor });

function fullTime(at: number): string {
  return new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/** The icon the Feed shows for the same agent; else the first letter of the name. */
function Avatar({ actor }: { actor: TaskActor }) {
  const icon = agentIconSvg(agentApp(actor));
  return icon
    ? <span className="comp-task-reports__avatar comp-task-reports__avatar--app" aria-hidden="true" dangerouslySetInnerHTML={{ __html: icon }} />
    : <span className="comp-task-reports__avatar" aria-hidden="true">{(actor.name.trim()[0] ?? "?").toUpperCase()}</span>;
}

interface ReaderProps {
  ctx: unknown;
  resourceId: string | null | undefined;
  id: string | null;
  /** Its row, when the list has it: shown while the body is read. */
  item: ReportItem | undefined;
  /** There is something to pick. */
  hint: boolean;
  /** An unread report is on the page. */
  onShown(id: string): void;
  /** In a narrow pane: to the list. */
  onBack?: () => void;
}

function Reader({ ctx, resourceId, id, item, hint, onShown, onBack }: ReaderProps) {
  const { report, error } = useReport(ctx, resourceId, id);
  const shown = item ?? report;
  // Being shown is what marks it, not the click: the page also opens with the report that was open
  // last. Only at first: a refused mark is not tried without end, and one marked unread in another
  // window stays unread.
  const looked = useRef(false);
  const readAt = shown?.readAt;
  useEffect(() => {
    if (!id || readAt === undefined || looked.current) return;
    looked.current = true;
    if (readAt === null) onShown(id);
  }, [id, readAt, onShown]);
  const openLink = useCallback((url: string) => {
    void Promise.resolve((ctx as { sdk?: { openExternal?(url: string): unknown } }).sdk?.openExternal?.(url)).catch(() => {});
  }, [ctx]);
  const gone = error != null && !shown;
  return (
    <section className="comp-task-reports__reader" aria-label="Report">
      {onBack && (
        <header className="comp-task-reports__toolbar" style={{ height: "var(--toolbar-height)" }}>
          <Button variant="ghost" size="sm" className="comp-task-reports__back" onClick={onBack}><ArrowLeft aria-hidden />Reports</Button>
        </header>
      )}
      {!id ? hint && <div className="comp-task-reports__hint">Pick a report to read it.</div>
        : gone ? <div className="comp-task-reports__hint">This report is no longer here.</div>
        : (
          <article className={`comp-task-reports__report${report?.format === "html" ? " comp-task-reports__report--html" : ""}`} data-rp-id={id} data-rp-type={ITEM_TYPE} data-rp-label={shown?.title} data-rp-source={resourceId ?? undefined}>
            {shown && <Head report={shown} />}
            {report ? <Body report={report} onOpenLink={openLink} />
              : error != null ? <div className="comp-task-reports__error" role="alert">The report could not be read.</div>
              : <ReportSkeleton />}
          </article>
        )}
    </section>
  );
}

function Head({ report }: { report: ReportItem }) {
  return (
    <div className="comp-task-reports__head">
      <h1 className="comp-task-reports__heading">{report.title}</h1>
      <div className="comp-task-reports__meta">
        <Avatar actor={report.sender} />
        <span className="comp-task-reports__sender">{nameOf(report.sender)}</span>
        {report.writer && <span className="comp-task-reports__writer">written by {report.writer.name}</span>}
        <time className="comp-task-reports__sent" dateTime={new Date(report.sentAt).toISOString()}>{fullTime(report.sentAt)}</time>
      </div>
    </div>
  );
}

function Body({ report, onOpenLink }: { report: { format: string; title: string; body: string }; onOpenLink(url: string): void }) {
  if (report.format === "html") return <ReportHtmlFrame html={report.body} title={report.title} onOpenLink={onOpenLink} />;
  // A format this version does not know is shown as the text it is.
  if (report.format !== "markdown") return <pre className="comp-task-reports__plain">{report.body}</pre>;
  return (
    <div
      className="comp-task-reports__body"
      onClick={(event) => {
        const href = (event.target as Element).closest("a")?.getAttribute("href");
        if (!href) return;
        // The page's frame opens no window: links go through the app.
        event.preventDefault();
        if (isWebAddress(href)) onOpenLink(href);
      }}
      dangerouslySetInnerHTML={{ __html: renderCommentMarkdown(report.body) }}
    />
  );
}
