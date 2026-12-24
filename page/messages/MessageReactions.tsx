// Reactions to a message (owner, 2026-12-24): emoji as in Slack, and a text of up to 256 characters as a bubble whose words show
// on hover. One field gives both: what is typed is the text, and finds an emoji.
import { useEffect, useRef, useState, type ComponentType, type KeyboardEvent, type ReactNode } from "react";
import { MessageCircle, SmilePlus } from "lucide-react";
import * as RPUI from "@rightplace/ui";
import { agoLabel } from "../feed/feedText";
import { useWho } from "../lib/people";
import { Tip } from "../lib/Tip";
import { ActorIcon } from "./ActorIcon";
import { findEmoji, isEmoji } from "./emoji";
import { GrowingText } from "./GrowingText";
import type { Given, Reaction } from "./messagesApi";

export const REACTION_TEXT_MAX = 256;
/** The number of characters left is shown from here on. */
const NEAR = 200;

const HoverCard = Reflect.get(RPUI, "HoverCard") as ComponentType<{ content: ReactNode; ariaLabel: string; contentClassName?: string; children: ReactNode }> | undefined;

export interface ReactionsProps {
  reactions: readonly Reaction[];
  now: number;
  /** Adds one of the person's, or takes it back. Left out: they may only look. */
  onReact?(given: Given, on: boolean): void;
  /** Their own text is to be changed. */
  onEditText?(): void;
}

/** What was given so far, under the message: an emoji once with its number, each text as a bubble. */
export function Reactions({ reactions, now, onReact, onEditText }: ReactionsProps) {
  const who = useWho();
  if (reactions.length === 0) return null;
  const name = (actor: Reaction["actors"][number]) => who({ author: actor.name, actor });
  return (
    <div className="comp-task-messages__reactions">
      {reactions.map((reaction) => {
        const by = reaction.actors.map(name).join(", ");
        const className = `comp-task-messages__reaction${reaction.mine ? " comp-task-messages__reaction--mine" : ""}`;
        if (reaction.text === undefined) {
          return (
            <Tip key={reaction.emoji} label={by}>
              <button type="button" className={className} aria-pressed={reaction.mine} aria-label={`${reaction.emoji} ${reaction.count}, ${by}`} disabled={!onReact} onClick={() => onReact?.({ emoji: reaction.emoji! }, !reaction.mine)}>
                {reaction.emoji}<span>{reaction.count}</span>
              </button>
            </Tip>
          );
        }
        const bubble = (
          <button type="button" className={`${className} comp-task-messages__reaction--text`} aria-label={`${by}: ${reaction.text}`} title={HoverCard ? undefined : `${by}: ${reaction.text}`} onClick={reaction.mine ? onEditText : undefined}>
            <ActorIcon actor={reaction.actors[0]} size={16} /><MessageCircle size={14} aria-hidden />
          </button>
        );
        const key = `text:${reaction.actors[0].kind}:${reaction.actors[0].accountId}:${reaction.actors[0].agent?.connectionId}:${reaction.at}`;
        if (!HoverCard) return <span key={key}>{bubble}</span>;
        return (
          <HoverCard key={key} ariaLabel={`Reaction of ${by}`} contentClassName="comp-task-messages__said" content={<><p>{reaction.text}</p><p className="comp-task-messages__said-by">{by}{reaction.at ? ` · ${agoLabel(reaction.at, now)}` : ""}</p></>}>
            {bubble}
          </HoverCard>
        );
      })}
    </div>
  );
}

export interface ReactButtonProps {
  reactions: readonly Reaction[];
  open: boolean;
  onOpen(open: boolean): void;
  onReact(given: Given, on: boolean): void;
}

/** The button beside a message and what it opens. */
export function ReactButton({ reactions, open, onOpen, onReact }: ReactButtonProps) {
  const at = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!at.current?.contains(event.target as Node)) onOpen(false); };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [open, onOpen]);
  return (
    <span ref={at} className="comp-task-messages__react">
      <Tip label="React"><button type="button" className="comp-task-messages__react-button" aria-label="React" aria-expanded={open} onClick={() => onOpen(!open)}><SmilePlus size={15} aria-hidden /></button></Tip>
      {open && <Panel reactions={reactions} onClose={() => onOpen(false)} onReact={(given, on) => { onOpen(false); onReact(given, on); }} />}
    </span>
  );
}

function Panel({ reactions, onClose, onReact }: { reactions: readonly Reaction[]; onClose(): void; onReact(given: Given, on: boolean): void }) {
  const own = reactions.find((reaction) => reaction.text !== undefined && reaction.mine)?.text;
  const [text, setText] = useState(own ?? "");
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => { panel.current?.scrollIntoView?.({ block: "nearest" }); }, []);
  const said = text.trim().replace(/\s+/g, " ");
  const emoji = findEmoji(text === own ? "" : text);
  const has = (one: string) => reactions.some((reaction) => reaction.emoji === one && reaction.mine);
  const left = REACTION_TEXT_MAX - [...text].length;
  const give = () => { if (said) onReact(isEmoji(said) ? { emoji: said } : { text: said }, true); };
  const onKey = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key !== "Escape" && !(event.key === "Enter" && event.target instanceof HTMLTextAreaElement)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") onClose(); else give();
  };
  return (
    <div ref={panel} className="comp-task-messages__react-panel" role="dialog" aria-label="React to this message" onKeyDown={onKey}>
      <GrowingText autoFocus minRows={1} value={text} placeholder="React with a few words, or find an emoji" aria-label="Reaction"
        onFocus={(event) => event.target.setSelectionRange(event.target.value.length, event.target.value.length)}
        onChange={(event) => setText([...event.target.value].slice(0, REACTION_TEXT_MAX).join(""))} />
      {said !== "" && !isEmoji(said) && said !== own && (
        <button type="button" className="comp-task-messages__react-say" onClick={give}><MessageCircle size={14} aria-hidden /><span>{own ? "Change my text" : "Leave these words"}</span>{REACTION_TEXT_MAX - left >= NEAR && <span>{left} left</span>}<span>↵</span></button>
      )}
      {own !== undefined && <button type="button" className="comp-task-messages__react-say" onClick={() => onReact({ text: own }, false)}><span>Remove my text</span></button>}
      {emoji.length > 0 && (
        <div className="comp-task-messages__react-emoji">
          {emoji.map((one) => <button key={one} type="button" aria-pressed={has(one)} aria-label={one} onClick={() => onReact({ emoji: one }, !has(one))}>{one}</button>)}
        </div>
      )}
    </div>
  );
}
