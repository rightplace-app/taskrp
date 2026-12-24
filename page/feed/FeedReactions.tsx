// Reactions under a comment (F11): the reactions so far as chips (a click toggles mine) and React,
// a small picker of 👍 🎉 👀 ✅ ❤️. Used in the Feed and in the ticket's Comment tab.
import { useState } from "react";
import { useWho } from "../lib/people";
import { useReadOnly } from "../lib/readOnly";
import { REACTION_EMOJI, type Reaction } from "./feedApi";

export interface FeedReactionsProps {
  reactions: readonly Reaction[];
  /** Adds or removes the person's reaction. */
  onToggle: (emoji: string, on: boolean) => void;
}

/** The reactions after toggling mine, for an immediate answer before the board confirms. */
export function toggled(reactions: readonly Reaction[], emoji: string, on: boolean, account?: string): Reaction[] {
  const rest = reactions.filter((r) => r.emoji !== emoji);
  const current = reactions.find((r) => r.emoji === emoji);
  const people = current?.actors ?? (current?.names ?? []).map((name) => ({ kind: name === "You" ? "user" as const : "agent" as const, name }));
  const own = (one: { kind: string; accountId?: string | null }) => one.kind === "user" && (!one.accountId || !account || one.accountId === account);
  const others = current?.mine ? people.filter((one) => !own(one)) : people;
  const next = on ? [...others, { kind: "user" as const, name: "You", ...(account ? { accountId: account } : {}) }] : others;
  const out = next.length > 0 ? [...rest, { emoji, count: next.length, mine: on, names: next.map((one) => one.name), actors: next }] : rest;
  return out.sort((a, b) => REACTION_EMOJI.indexOf(a.emoji as never) - REACTION_EMOJI.indexOf(b.emoji as never));
}

export function FeedReactions({ reactions, onToggle }: FeedReactionsProps) {
  const [picking, setPicking] = useState(false);
  const who = useWho();
  const readOnly = useReadOnly();
  return (
    <>
      {reactions.map((r) => (
        <button
          key={r.emoji}
          type="button"
          className={`comp-task-feed__reaction${r.mine ? " comp-task-feed__reaction--mine" : ""}`}
          aria-pressed={r.mine}
          title={(r.actors?.map((actor) => who({ author: actor.name, actor })) ?? r.names).join(", ")}
          disabled={readOnly}
          onClick={() => onToggle(r.emoji, !r.mine)}
        >
          {r.emoji} <span className="comp-task-feed__reaction-count">{r.count}</span>
        </button>
      ))}
      {!readOnly && <button type="button" className="comp-task-feed__action" aria-expanded={picking} onClick={() => setPicking((open) => !open)}>React</button>}
      {picking && (
        <span className="comp-task-feed__picker" role="group" aria-label="Reactions">
          {REACTION_EMOJI.map((emoji) => {
            const mine = reactions.some((r) => r.emoji === emoji && r.mine);
            return (
              <button key={emoji} type="button" aria-pressed={mine} title={emoji}
                onClick={() => { setPicking(false); onToggle(emoji, !mine); }}>
                {emoji}
              </button>
            );
          })}
        </span>
      )}
    </>
  );
}
