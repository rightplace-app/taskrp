// The first placeholder of a board, in the shape of what the board will open in: Decisions, the Feed,
// Messages and Insights have their own, everything else is a view of the tickets.
import { useEffect, useState, type ReactNode } from "react";
import { getAppletUiState } from "@rightplace/applet-sdk/v2";
import { DECISIONS } from "../../decisions/decisionsApi";
import { DecisionsSkeleton } from "../../decisions/DecisionsSkeleton";
import { FEED } from "../../feed/feedApi";
import { FeedSkeleton } from "../../feed/FeedSkeleton";
import { INSIGHTS } from "../../insights/insightsApi";
import { InsightsSkeleton } from "../../insights/InsightsSkeleton";
import { isMessagesRow } from "../../messages/messagesApi";
import { MessagesSkeleton } from "../../messages/MessagesSkeleton";
import { ALL_TASKS } from "../../table/buildRows";
import { groupScopedKey } from "../../table/groupViewState";
import { resolveViewMode, type TaskViewMode } from "../../table/viewMode";
import { TaskSkeleton, viewModeKey } from "./TaskSkeleton";
import "./panel-skeletons.css";

export type OpeningView = TaskViewMode | "decisions" | "feed" | "messages" | "insights";
type Ctx = Parameters<typeof getAppletUiState>[0] & { resourceId?: string | null };

/** What the person last had open on this board, as the page will read it. */
async function readOpeningView(ctx: Ctx): Promise<OpeningView> {
  const read = <T,>(key: string, none: T) => getAppletUiState<T>(ctx, key, none).catch(() => none);
  const id = ctx.resourceId;
  const [pipeline, group] = await Promise.all([read<string | null>(`rp:taskPipelineSelected:${id}`, null), read(`rp:stageTableGroup:${id}`, ALL_TASKS)]);
  if (!pipeline) {
    if (group === DECISIONS) return "decisions";
    if (group === FEED) return "feed";
    if (group === INSIGHTS) return "insights";
    if (isMessagesRow(group)) return "messages";
  }
  const [own, board] = await Promise.all([
    read<string | null>(groupScopedKey(viewModeKey(id), pipeline ? `pipeline:${pipeline}` : group), null), read(viewModeKey(id), "list"),
  ]);
  return resolveViewMode(own ?? board);
}

/** The last answer: the page's own placeholder goes on where the one before it stopped. */
let known: { resourceId: string | null | undefined; view: OpeningView } | null = null;

/** The view the board will open in; null until the stored choice is read. */
export function useOpeningView(ctx: Ctx): OpeningView | null {
  const [view, setView] = useState<OpeningView | null>(() => (known && known.resourceId === ctx.resourceId ? known.view : null));
  useEffect(() => {
    let current = true;
    void readOpeningView(ctx).then((read) => {
      known = { resourceId: ctx.resourceId, view: read };
      if (current) setView(read);
    });
    return () => { current = false; };
  }, [ctx]);
  return view;
}

const Bar = ({ width, end }: { width: string; end?: boolean }) => (
  <span className={`comp-task-skeleton__bar comp-task-skeleton__bar--field${end ? " comp-task-skeleton__bar--end" : ""}`} style={{ width, height: 20 }} />
);

/** The frame of one of the four views, with its bar and its own placeholder. */
function Frame({ name, bar, children }: { name: "decisions" | "feed" | "insights"; bar: ReactNode; children: ReactNode }) {
  return (
    <div className={`comp-task-${name}`}>
      <div className={`comp-task-${name}__toolbar`} style={{ height: "var(--toolbar-height)" }}>{bar}</div>
      <div className={`comp-task-${name}__scroll`}><div className={`comp-task-${name}__${name === "insights" ? "page" : "list"}`}>{children}</div></div>
    </div>
  );
}

export function OpeningSkeleton({ ctx }: { ctx: Ctx }) {
  const view = useOpeningView(ctx);
  if (view === "decisions" || view === "feed" || view === "insights" || view === "messages") {
    return (
      <div className="comp-task-skeleton comp-task-skeleton--view">
        {view === "decisions" ? <Frame name="decisions" bar={<Bar width="200px" />}><DecisionsSkeleton closed={false} /></Frame>
          : view === "feed" ? <Frame name="feed" bar={<><Bar width="140px" /><Bar width="96px" /></>}><FeedSkeleton /></Frame>
          : view === "insights" ? <Frame name="insights" bar={<Bar width="120px" />}><InsightsSkeleton /></Frame>
          : (
            <div className="comp-task-messages">
              <div className="comp-task-messages__inbox comp-task-skeleton__inbox">
                <div className="comp-task-messages__toolbar" style={{ height: "var(--toolbar-height)" }}><Bar width="60%" /></div>
                <div className="comp-task-messages__list"><MessagesSkeleton /></div>
              </div>
            </div>
          )}
      </div>
    );
  }
  return <TaskSkeleton mode={view} />;
}
