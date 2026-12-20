// The Feed view (docs/feed-design.md, mockup docs/mockups/feed-mockup.html): the board's comments and
// Log as one timeline, shown in the main area when the sidebar's Feed row is selected.
import { useFeed } from "./useFeed";
import "./feed.css";

export interface FeedViewProps {
  ctx: unknown;
  resourceId: string | null | undefined;
  ticketPrefix?: string | null;
  onOpenTask: (taskId: string) => void;
}

export function FeedView({ ctx, resourceId, ticketPrefix, onOpenTask }: FeedViewProps) {
  const feed = useFeed(ctx, resourceId, {});
  return (
    <div className="comp-task-feed">
      <div className="comp-task-feed__toolbar" style={{ height: "var(--toolbar-height)" }} />
      <div className="comp-task-feed__scroll">
        <div className="comp-task-feed__list">
          {feed.error != null && <div className="comp-task-feed__error" role="alert">{String(feed.error)}</div>}
          {!feed.loading && feed.items.length === 0 && !feed.error && (
            <div className="comp-task-feed__empty">
              <div className="comp-task-feed__empty-title">Nothing here yet</div>
              <div className="comp-task-feed__empty-text">Comments and changes on tickets show here as they happen.</div>
            </div>
          )}
          {feed.items.map((item) => (
            <button key={item.id} type="button" className="comp-task-feed__log" onClick={() => item.taskId && onOpenTask(item.taskId)}>
              {item.actor.name} {item.comment?.body ?? item.log?.message ?? item.pipeline?.message ?? item.pipeline?.event}
              {item.task?.number != null && ` ${ticketPrefix ? `${ticketPrefix}-` : "#"}${item.task.number}`}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
