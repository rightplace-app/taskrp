// The Insights view (docs/insights-design.md): four
// numbers that open their list, what running pipelines wait for, how each group moves and whether the
// pile shrinks. Little text; a click shows more.
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { SegmentedToggle } from "@rightplace/ui";
import { useAppletUiState } from "@rightplace/applet-sdk/v2";
import { agoText } from "../graph/pipelineOverlay";
import { useInsights, useInsightsHistory, type HistoryRange, type InsightGroup, type Insights, type WaitReason } from "./insightsApi";
import { InsightsGraphs } from "./InsightsGraphs";
import { dayLabel, hasReasons, insightRows, reasonRows, splitGroups, TABS, WAIT_LABELS, type InsightRow, type InsightTab } from "./insightsRows";
import { InsightsSkeleton } from "./InsightsSkeleton";
import "./insights.css";

export interface InsightsViewProps {
  ctx: unknown;
  resourceId: string | null | undefined;
  ticketPrefix?: string | null;
  onOpenTicket: (taskId: string) => void;
  onOpenPipeline: (pipelineId: string) => void;
  onOpenDecision: (decisionId: string) => void;
  onOpenGroup: (groupId: string) => void;
}

/** Rows shown before "N more". */
const SHOWN = 7;
const BAR_PX = 118;
/** Up to this wide, names come first (insights.css, `--narrow`): a class, not a container query (decisions.css says why). */
const NARROW_PX = 520;

type Page = "now" | "graphs";
const PAGES: { value: Page; label: string }[] = [{ value: "now", label: "Now" }, { value: "graphs", label: "Graphs" }];
const RANGES: { value: HistoryRange; label: string }[] = [{ value: "day", label: "24 hours" }, { value: "week", label: "7 days" }, { value: "all", label: "All" }];

export function InsightsView(props: InsightsViewProps) {
  const { ctx, resourceId } = props;
  const [savedPage, setPage] = useAppletUiState<Page>(ctx as never, `rp:taskInsightsPage:${resourceId ?? ""}`, "now");
  const [savedRange, setRange] = useAppletUiState<HistoryRange>(ctx as never, `rp:taskInsightsRange:${resourceId ?? ""}`, "week");
  const page = savedPage === "graphs" ? "graphs" : "now";
  const range = RANGES.some((r) => r.value === savedRange) ? savedRange : "week";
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
  return (
    <div ref={root} className={`comp-task-insights${narrow ? " comp-task-insights--narrow" : ""}`} data-rp-type="task.insights">
      <div className="comp-task-insights__toolbar" style={{ height: "var(--toolbar-height)" }}>
        <SegmentedToggle<Page> value={page} onChange={setPage} options={PAGES} />
        {page === "graphs" && <SegmentedToggle<HistoryRange> value={range} onChange={setRange} options={RANGES} />}
      </div>
      <div className="comp-task-insights__scroll">
        <div className={`comp-task-insights__page${page === "graphs" ? " comp-task-insights__page--graphs" : ""}`}>
          {page === "graphs" ? <Graphs {...props} range={range} /> : <Now {...props} />}
        </div>
      </div>
    </div>
  );
}

const Unread = ({ error }: { error: unknown }) => (error
  ? <div className="comp-task-insights__error" role="alert">Insights could not be read.</div>
  : <InsightsSkeleton />);

function Now(props: InsightsViewProps) {
  const { data, error } = useInsights(props.ctx, props.resourceId);
  return data ? <InsightsBody {...props} data={data} /> : <Unread error={error} />;
}

function Graphs({ ctx, resourceId, range, onOpenPipeline, onOpenDecision, onOpenGroup }: InsightsViewProps & { range: HistoryRange }) {
  const { data, error } = useInsightsHistory(ctx, resourceId, range);
  return data ? <InsightsGraphs data={data} onOpenPipeline={onOpenPipeline} onOpenDecision={onOpenDecision} onOpenGroup={onOpenGroup} /> : <Unread error={error} />;
}

function InsightsBody({ ctx, resourceId, data, ticketPrefix, onOpenTicket, onOpenPipeline, onOpenDecision, onOpenGroup }: InsightsViewProps & { data: Insights }) {
  const [savedTab, setTab] = useAppletUiState<InsightTab>(ctx as never, `rp:taskInsightsTab:${resourceId ?? ""}`, "waiting");
  const tab = TABS.some((t) => t.id === savedTab) ? savedTab : "waiting";
  // A picked reason takes the list over until a number is picked, or nothing has it any more.
  const [picked, setPicked] = useState<WaitReason | null>(null);
  const reasons = useMemo(() => (hasReasons(data) ? reasonRows(data) : []), [data]);
  const reason = picked && reasons.some((r) => r.reason === picked) ? picked : null;
  const [all, setAll] = useState(false);
  const [unfolded, setUnfolded] = useState<string | null>(null);
  const rows = useMemo(() => insightRows(data, tab, reason, ticketPrefix), [data, tab, reason, ticketPrefix]);
  const shown = all ? rows : rows.slice(0, SHOWN);
  const show = (next: () => void) => { next(); setAll(false); setUnfolded(null); };

  const openRow = (row: InsightRow) => {
    if (row.item.kind === "ticket") onOpenTicket(row.item.id);
    else if (row.item.kind === "decision") onOpenDecision(row.item.id);
    else setUnfolded(unfolded === row.key ? null : row.key);
  };
  const most = Math.max(1, ...reasons.map((r) => r.count));

  return (
    <>
      <div className="comp-task-insights__figures" role="tablist" aria-label="Needs attention">
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" title={t.title} aria-selected={!reason && tab === t.id}
            className={`comp-task-insights__figure${!reason && tab === t.id ? " comp-task-insights__figure--active" : ""}`}
            onClick={() => show(() => { setPicked(null); setTab(t.id); })}>
            <span className="comp-task-insights__value">{data[t.id].total}</span>
            <span className="comp-task-insights__label">{t.label}</span>
          </button>
        ))}
      </div>
      <div className="comp-task-insights__list">
        {rows.length === 0 && <div className="comp-task-insights__empty">Nothing here.</div>}
        {shown.map((row) => (
          <Row key={row.key} row={row} now={data.at} source={resourceId} open={unfolded === row.key} onOpen={() => openRow(row)} onOpenPipeline={onOpenPipeline} />
        ))}
        {rows.length > shown.length && (
          <button type="button" className="comp-task-insights__more" onClick={() => setAll(true)}>{rows.length - shown.length} more</button>
        )}
      </div>

      {reasons.length > 0 && (
        <section className="comp-task-insights__section comp-task-insights__reasons">
          <h2 className="comp-task-insights__heading">Running pipelines wait for</h2>
          {reasons.map((r) => (
            <button key={r.reason} type="button" aria-pressed={reason === r.reason}
              className={`comp-task-insights__reason${reason === r.reason ? " comp-task-insights__reason--active" : ""}`}
              onClick={() => show(() => setPicked(reason === r.reason ? null : r.reason))}>
              <span>{WAIT_LABELS[r.reason]}</span>
              <span className="comp-task-insights__reason-bar">
                <span className="comp-task-insights__reason-fill" style={{ width: `${(r.count / most) * 60}%` }} />
                {r.count}
              </span>
            </button>
          ))}
        </section>
      )}

      <Groups groups={data.groups} source={resourceId} onOpenGroup={onOpenGroup} />
      <Days data={data} />
    </>
  );
}

function Row({ row, now, source, open, onOpen, onOpenPipeline }: { row: InsightRow; now: number; source?: string | null; open: boolean; onOpen(): void; onOpenPipeline(id: string): void }) {
  const { item } = row;
  const folds = item.kind === "pipeline";
  return (
    <div className="comp-task-insights__row" data-rp-id={item.id} data-rp-type={`task.${item.kind}`} data-rp-label={row.title} data-rp-source={source ?? undefined}>
      <button type="button" className="comp-task-insights__row-line" onClick={onOpen} {...(folds ? { "aria-expanded": open } : {})}>
        <span className="comp-task-insights__lead">{row.lead}</span>
        <span className="comp-task-insights__title">{row.title}</span>
        {row.reason && <span className={`comp-task-insights__tag${row.reason === "person" ? " comp-task-insights__tag--person" : ""}`}>{WAIT_LABELS[row.reason]}</span>}
        <span className="comp-task-insights__detail">{open ? "" : row.detail}</span>
        <span className="comp-task-insights__ago">{agoText(Math.max(0, Math.floor((now - item.at) / 1000)))}</span>
      </button>
      {folds && open && (
        <div className="comp-task-insights__report">
          {item.step && <div className="comp-task-insights__step">{item.step}</div>}
          <div className="comp-task-insights__report-text">{item.report || "No report yet"}</div>
          <button type="button" className="comp-task-insights__open" onClick={() => onOpenPipeline(item.id)}>Open pipeline</button>
        </div>
      )}
    </div>
  );
}

const Key = ({ tone, children }: { tone: string; children: string }) => (
  <span className="comp-task-insights__key"><span className={`comp-task-insights__swatch comp-task-insights__tone--${tone}`} />{children}</span>
);

function Groups({ groups, source, onOpenGroup }: { groups: readonly InsightGroup[]; source?: string | null; onOpenGroup(id: string): void }) {
  const [all, setAll] = useState(false);
  const { moved, still } = useMemo(() => splitGroups(groups), [groups]);
  if (groups.length === 0) return null;
  const Icon = all ? ChevronDown : ChevronRight;
  return (
    <section className="comp-task-insights__section comp-task-insights__groups">
      <h2 className="comp-task-insights__heading">Groups <span className="comp-task-insights__note">last 24 hours</span>
        <span className="comp-task-insights__legend"><Key tone="done">Done</Key><Key tone="review">Review</Key><Key tone="progress">In progress</Key></span>
      </h2>
      <div className="comp-task-insights__group comp-task-insights__group--head"><span /><span /><span /><span>Done</span><span>New</span></div>
      {moved.map((g) => <Group key={g.id} group={g} source={source} onOpen={onOpenGroup} />)}
      {still.length > 0 && (
        <button type="button" className="comp-task-insights__more" aria-expanded={all} onClick={() => setAll(!all)}>
          <Icon size={14} aria-hidden />{still.length} {still.length === 1 ? "group" : "groups"} without change
        </button>
      )}
      {all && still.map((g) => <Group key={g.id} group={g} source={source} onOpen={onOpenGroup} />)}
    </section>
  );
}

function Group({ group: g, source, onOpen }: { group: InsightGroup; source?: string | null; onOpen(id: string): void }) {
  const rest = g.total - g.done - g.review - g.inProgress;
  const parts: [string, number][] = [["done", g.done], ["review", g.review], ["progress", g.inProgress], ["rest", rest]];
  const change = (n: number) => <span className={n ? "" : "comp-task-insights__none"}>{n ? `+${n}` : "0"}</span>;
  return (
    <button type="button" className="comp-task-insights__group" onClick={() => onOpen(g.id)}
      title={`${g.done} done, ${g.review} in review, ${g.inProgress} in progress, ${rest} to do`}
      data-rp-id={g.id} data-rp-type="task.group" data-rp-label={g.title} data-rp-source={source ?? undefined}>
      <span className="comp-task-insights__group-title">{g.title}</span>
      <span className="comp-task-insights__bar">
        {parts.filter(([, n]) => n > 0).map(([tone, n]) => <span key={tone} className={`comp-task-insights__tone--${tone}`} style={{ flexGrow: n }} />)}
      </span>
      <span>{g.done}/{g.total}</span>
      {change(g.doneLately)}
      {change(g.newLately)}
    </button>
  );
}

function Days({ data }: { data: Insights }) {
  const { days } = data;
  const max = Math.max(1, ...days.flatMap((d) => [d.new, d.done]));
  const column = (n: number, tone: string, name: string) => (
    <span className="comp-task-insights__column" title={`${n} ${name}`}>{n}<span className={`comp-task-insights__column-bar comp-task-insights__tone--${tone}`} style={{ height: n ? Math.max(2, Math.round((n / max) * BAR_PX)) : 0 }} /></span>
  );
  return (
    <section className="comp-task-insights__section comp-task-insights__days">
      <h2 className="comp-task-insights__heading">{data.open} open <span className="comp-task-insights__note">{data.openAtMidnight} yesterday</span>
        <span className="comp-task-insights__legend"><Key tone="new">New</Key><Key tone="done">Done</Key></span>
      </h2>
      <div className="comp-task-insights__chart">
        {days.map((d, i) => (
          <div key={d.date} className="comp-task-insights__day" aria-label={`${dayLabel(days, i)}: ${d.new} new, ${d.done} done`}>
            <div className="comp-task-insights__columns">{column(d.new, "new", "new")}{column(d.done, "done", "done")}</div>
            <div className="comp-task-insights__date">{dayLabel(days, i)}</div>
          </div>
        ))}
      </div>
    </section>
  );
}
