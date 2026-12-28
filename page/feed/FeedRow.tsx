// One Feed item, as approved in docs/mockups/feed-mockup.html: a comment is a card (avatar, name,
// time, the ticket, the body); a Log entry, pipeline event or progress report is one light line
// with no panel and no actions.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { renderCommentMarkdown } from "../lib/commentMarkdown";
import { useTicketLook } from "../mentions/mentionBoard";
import type { FeedItem } from "./feedApi";
import { agoLabel, pipelineText, ticketKey } from "./feedText";
import { agentApp, agentIconSvg } from "../lib/agentIcons";
import { ActorAvatar, ActorName, usePeople, useWho } from "../lib/people";

export interface FeedRowProps {
  item: FeedItem;
  ticketPrefix?: string | null;
  selected?: boolean;
  onOpen: (item: FeedItem) => void;
  /** Instead of the line's own words: a sweep's "set priority on 22 tickets" (no ticket then). */
  summary?: string;
  /** At the end of a Log line: "+3" for folded entries (F5). */
  fold?: ReactNode;
  /** Under a comment's body: reactions and Reply (F8, F11). */
  actions?: ReactNode;
  /** Under a comment card: the reply editor (F8). */
  after?: ReactNode;
}

/** Now, again every minute, so "5m ago" stays true while the view is open. */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function fullTime(at: number): string {
  return new Date(at).toLocaleString(undefined, { dateStyle: "full", timeStyle: "short" });
}

function ticketText(item: FeedItem, prefix?: string | null): string | null {
  const key = ticketKey(prefix, item.task?.number);
  if (!key) return null;
  return item.task?.title ? `${key} ${item.task.title}` : key;
}

export function FeedRow(props: FeedRowProps) {
  return props.item.kind === "comment" ? <CommentCard {...props} /> : <LogLine {...props} />;
}

function CommentCard({ item, ticketPrefix, selected, onOpen, actions, after }: FeedRowProps) {
  const now = useNow();
  const name = useWho()({ author: item.actor.name, actor: item.actor });
  const agent = item.actor.kind === "agent";
  const ticket = ticketText(item, ticketPrefix);
  const body = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const tickets = useTicketLook();
  const [clamped, setClamped] = useState(false);
  useLayoutEffect(() => {
    const el = body.current;
    if (el && !expanded) setClamped(el.scrollHeight > el.clientHeight + 1);
  }, [item.comment?.body, expanded]);
  return (
    <article
      className={`comp-task-feed__comment${selected ? " comp-task-feed__comment--selected" : ""}`}
      data-rp-id={item.id}
      data-rp-type="task.feed.comment"
      data-rp-label={item.comment?.body}
      data-context-task={item.taskId ?? undefined}
    >
      {/* An agent's comment shows its picture, else its app's icon (Claude Code, Codex, Grok, OpenCode, Hermes), a person's their picture. */}
      <ActorAvatar actor={item.actor} size={28} className="comp-task-feed__avatar" />
      <div className="comp-task-feed__head">
        <ActorName className="comp-task-feed__actor" actor={item.actor}>{name}</ActorName>
        {agent && <span className="comp-task-feed__muted">· agent</span>}
        {item.comment?.edited && <span className="comp-task-feed__muted">· edited</span>}
        <time className="comp-task-feed__time" dateTime={new Date(item.at).toISOString()} title={fullTime(item.at)}>{agoLabel(item.at, now)}</time>
      </div>
      {ticket && (
        <button type="button" className="comp-task-feed__ticket comp-task-feed__ticket--line" title={ticket} onClick={() => onOpen(item)}>
          {ticket}
        </button>
      )}
      <div
        ref={body}
        className={`comp-task-feed__body${expanded ? "" : " comp-task-feed__body--clamp"}`}
        dangerouslySetInnerHTML={{ __html: renderCommentMarkdown(item.comment?.body ?? "", tickets) }}
      />
      {(clamped || expanded) && (
        <button type="button" className="comp-task-feed__more" onClick={() => setExpanded((open) => !open)}>
          {expanded ? "Show less" : "Show more"}
        </button>
      )}
      {actions && <div className="comp-task-feed__actions">{actions}</div>}
      {after}
    </article>
  );
}

function LogLine({ item, ticketPrefix, selected, onOpen, fold, summary }: FeedRowProps) {
  const now = useNow();
  const name = useWho()({ author: item.actor.name, actor: item.actor });
  const key = summary ? null : ticketKey(ticketPrefix, item.task?.number);
  // On the timeline an agent's line carries its picture or its app's icon instead of the dot.
  const logIcon = agentIconSvg(agentApp(item.actor));
  const pictured = !!usePeople().agent(item.actor.agent?.connectionId)?.picture;
  const what = summary ?? (item.kind === "log"
    ? item.log?.action === "created" ? "created" : item.log?.message ?? ""
    : pipelineText(item));
  // "created TASK-12 Title"; other entries end with " · TASK-12 Title".
  const sep = item.kind === "log" && item.log?.action === "created" ? " " : " · ";
  const full = `${name} ${what}${key ? `${sep}${key}${item.task?.title ? ` ${item.task.title}` : ""}` : ""}`;
  return (
    <div
      className={`comp-task-feed__log${selected ? " comp-task-feed__log--selected" : ""}`}
      data-rp-id={item.id}
      data-rp-type={`task.feed.${item.kind}`}
      data-rp-label={item.kind === "log" ? item.log?.message || what : item.pipeline?.title ?? what}
      data-context-task={item.taskId ?? undefined}
      data-context-pipeline={item.pipeline?.id}
      role="button"
      tabIndex={0}
      title={full}
      onClick={() => onOpen(item)}
      onKeyDown={(e) => { if (e.key === "Enter") onOpen(item); }}
    >
      {pictured ? <ActorAvatar actor={item.actor} size={13} className="comp-task-feed__log-mark" /> : logIcon
        ? <span className="comp-task-feed__log-mark comp-task-feed__log-mark--app" aria-hidden="true" dangerouslySetInnerHTML={{ __html: logIcon }} />
        : <span className={`comp-task-feed__log-mark comp-task-feed__log-mark--${item.kind}`} aria-hidden="true" />}
      <span className="comp-task-feed__log-text">
        <ActorName className="comp-task-feed__name" actor={item.actor}>{name}</ActorName> {what}
        {key && <>{sep}<b>{key}</b>{item.task?.title ? ` ${item.task.title}` : ""}</>}
      </span>
      {fold}
      <time className="comp-task-feed__time" dateTime={new Date(item.at).toISOString()} title={fullTime(item.at)}>{agoLabel(item.at, now)}</time>
    </div>
  );
}
