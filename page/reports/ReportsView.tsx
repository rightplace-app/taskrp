// The Reports view (docs/reports-design.md): an inbox. The list is a column of the page on the left
// (the owner's choice for this page), the opened report on the right; a narrow pane shows one of them.
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, Mail } from "lucide-react";
import { Button } from "@rightplace/ui";
import { useAppletUiState } from "@rightplace/applet-sdk/v2";
import { actorLabel, type TaskActor } from "../lib/taskActivity";
import { agentApp, agentIconSvg } from "../lib/agentIcons";
import { renderCommentMarkdown } from "../lib/commentMarkdown";
import { agoLabel } from "../feed/feedText";
import { useNow } from "../feed/FeedRow";
import { ReportHtmlFrame } from "./ReportHtmlFrame";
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

export function ReportsView({ ctx, resourceId }: ReportsViewProps) {
  const reports = useReports(ctx, resourceId);
  const [openId, setOpenId] = useAppletUiState<string | null>(ctx as never, `rp:taskReportOpen:${resourceId ?? ""}`, null);
  const root = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => { if (el.clientWidth > 0) setNarrow(el.clientWidth <= NARROW_PX); };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const open = useCallback((report: ReportItem) => {
    setOpenId(report.id);
    if (report.readAt === null) reports.mark(report.id, true);
  }, [setOpenId, reports.mark]);

  return (
    <div ref={root} className={`comp-task-reports${narrow ? " comp-task-reports--narrow" : ""}`} data-rp-type="task.reports">
      {!(narrow && openId) && <Inbox reports={reports} openId={openId} source={resourceId} onOpen={open} />}
      {!(narrow && !openId) && (
        <Reader key={openId} ctx={ctx} resourceId={resourceId} id={openId} item={reports.items.find((r) => r.id === openId)} hint={reports.total > 0}
          onBack={narrow ? () => setOpenId(null) : undefined} onMark={reports.mark} />
      )}
    </div>
  );
}

function Inbox({ reports, openId, source, onOpen }: { reports: ReportsState; openId: string | null; source?: string | null; onOpen(report: ReportItem): void }) {
  const now = useNow();
  const scroller = useRef<HTMLDivElement>(null);
  const { items, total, unread, loading, error, hasMore, loadMore } = reports;
  const loadAhead = useCallback(() => {
    const el = scroller.current;
    if (el && hasMore && el.scrollHeight - el.scrollTop - el.clientHeight < LOAD_AHEAD_PX) loadMore();
  }, [hasMore, loadMore]);
  // A short page may not fill the column.
  useLayoutEffect(loadAhead, [loadAhead, items.length]);
  return (
    <section className="comp-task-reports__inbox" aria-label="Reports">
      <header className="comp-task-reports__toolbar" style={{ height: "var(--toolbar-height)" }}>
        <span className="comp-task-reports__count">{loading || total === 0 ? "" : unread > 0 ? `${unread} unread` : `${total} ${total === 1 ? "report" : "reports"}`}</span>
      </header>
      <div ref={scroller} className="comp-task-reports__list" onScroll={loadAhead}>
        {error != null && <div className="comp-task-reports__error" role="alert">Reports could not be read.</div>}
        {loading && <ReportsSkeleton />}
        {!loading && error == null && total === 0 && (
          <div className="comp-task-reports__empty">
            <div className="comp-task-reports__empty-title">No reports yet</div>
            <div className="comp-task-reports__empty-text">Reports your agents send show here.</div>
          </div>
        )}
        {items.map((report) => <Row key={report.id} report={report} open={report.id === openId} now={now} source={source} onOpen={onOpen} />)}
      </div>
    </section>
  );
}

function Row({ report, open, now, source, onOpen }: { report: ReportItem; open: boolean; now: number; source?: string | null; onOpen(report: ReportItem): void }) {
  const unread = report.readAt === null;
  return (
    <button
      type="button"
      className={`comp-task-reports__row${open ? " comp-task-reports__row--open" : ""}${unread ? " comp-task-reports__row--unread" : ""}`}
      aria-current={open ? "true" : undefined}
      onClick={() => onOpen(report)}
      data-rp-id={report.id}
      data-rp-type="task.report"
      data-rp-label={report.title}
      data-rp-source={source ?? undefined}
    >
      <Avatar actor={report.sender} />
      <span className="comp-task-reports__from">{nameOf(report.sender)}</span>
      <time className="comp-task-reports__time" dateTime={new Date(report.sentAt).toISOString()} title={fullTime(report.sentAt)}>{agoLabel(report.sentAt, now)}</time>
      <span className="comp-task-reports__line">
        <span className="comp-task-reports__title">{report.title}</span>
        {unread && <span className="comp-task-reports__dot" role="img" aria-label="Unread" />}
      </span>
      <span className="comp-task-reports__preview">{report.preview}</span>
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
  onBack?: () => void;
  onMark(id: string, read: boolean): void;
}

function Reader({ ctx, resourceId, id, item, hint, onBack, onMark }: ReaderProps) {
  const { report, error } = useReport(ctx, resourceId, id);
  const openLink = useCallback((url: string) => {
    void Promise.resolve((ctx as { sdk?: { openExternal?(url: string): unknown } }).sdk?.openExternal?.(url)).catch(() => {});
  }, [ctx]);
  const shown = item ?? report;
  const gone = error != null && !shown;
  // Read again after "Mark as unread": the list says so, the opened report was read before.
  const read = item ? item.readAt !== null : true;
  return (
    <section className="comp-task-reports__reader" aria-label="Report">
      <header className="comp-task-reports__toolbar" style={{ height: "var(--toolbar-height)" }}>
        {onBack && <Button variant="ghost" size="sm" className="comp-task-reports__back" onClick={onBack}><ArrowLeft aria-hidden />Reports</Button>}
        {id && shown && read && (
          <Button variant="ghost" size="sm" className="comp-task-reports__unread" onClick={() => onMark(id, false)}><Mail aria-hidden />Mark as unread</Button>
        )}
      </header>
      {!id ? hint && <div className="comp-task-reports__hint">Pick a report to read it.</div>
        : gone ? <div className="comp-task-reports__hint">This report is no longer here.</div>
        : (
          <article className={`comp-task-reports__report${report?.format === "html" ? " comp-task-reports__report--html" : ""}`} data-rp-id={id} data-rp-type="task.report" data-rp-label={shown?.title} data-rp-source={resourceId ?? undefined}>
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
