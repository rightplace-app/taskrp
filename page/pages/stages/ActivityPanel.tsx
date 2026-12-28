// A ticket's Activity: its comments and its changes in one line of time, oldest first, with the
// comment box under it. "Comments" leaves the changes out.
import { useMemo, useState } from "react";
import { SegmentedToggle } from "@rightplace/ui";
import CommentPanel from "./CommentPanel";
import { LogRow, useTaskLog, type LogWhere } from "./LogPanel";

type Shown = "all" | "comments";
const SHOWN: Array<{ value: Shown; label: string }> = [{ value: "all", label: "All" }, { value: "comments", label: "Comments" }];

export interface ActivityPanelProps {
  taskId: string;
  projectId: string;
  stageId: string;
  onCommentChange?: () => void;
  /** Bump to read the changes again. */
  logVersion: number;
  /** A comment or a change to bring into view (opened from the Feed). */
  focusId?: string | null;
  where?: LogWhere;
  /** False while another tab of the ticket covers it. */
  inView?: boolean;
}

export default function ActivityPanel({ taskId, projectId, stageId, onCommentChange, logVersion, focusId, where, inView = true }: ActivityPanelProps) {
  const [shown, setShown] = useState<Shown>("all");
  // An entry opened from the Feed is always in "All"; set while rendering, so it is there when it is looked for.
  const [focused, setFocused] = useState(focusId);
  if (focusId !== focused) {
    setFocused(focusId);
    if (focusId) setShown("all");
  }
  const { entries, loading } = useTaskLog(taskId, logVersion);
  const changes = useMemo(
    () => entries.filter((entry) => entry.action !== "comment").map((entry) => ({ key: entry.id, at: entry.createdAt, node: <LogRow entry={entry} taskId={taskId} where={where} /> })),
    [entries, taskId, where],
  );
  const all = shown === "all";
  return (
    <CommentPanel
      taskId={taskId} projectId={projectId} stageId={stageId} onChange={onCommentChange} focusId={focusId} inView={inView}
      others={all ? changes : undefined} othersLoading={all && loading} emptyText={all ? "No activity yet" : "No comments yet"}
      tools={<div className="comp-task-activity__tools"><SegmentedToggle<Shown> aria-label="What Activity shows" value={shown} onChange={setShown} options={SHOWN} /></div>}
    />
  );
}
