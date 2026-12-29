// Find in an opened thread (Cmd/Ctrl+F): RightPlace's own find bar over the title, the messages and the names of their
// files (owner, 2026-12-28: one find everywhere). A RightPlace whose Core UI does not have it yet shows none, as before.
import { useEffect, type RefObject } from "react";
import { flushSync } from "react-dom";
import * as RightPlaceUI from "@rightplace/ui";

// Taken from the whole module: a page that imports a name an older Core UI does not have would not load at all there.
const { FindBar, useTextFind } = RightPlaceUI as Partial<Pick<typeof RightPlaceUI, "FindBar" | "useTextFind">>;
export const canFind = FindBar !== undefined && useTextFind !== undefined;

const WORDS = ["heading", "body", "plain", "frame", "file-name"].map((part) => `.comp-task-messages__${part}`).join(",");

/** Who wrote the message a place is in, and when. */
function where(element: Element): string {
  const message = element.closest("[data-message]");
  if (!message) return "Title";
  return [message.querySelector(".comp-task-messages__sender"), message.querySelector(".comp-task-messages__sent time")].map((one) => one?.textContent?.trim()).filter(Boolean).join(" · ");
}

export interface ThreadFindProps {
  ctx: unknown;
  scroller: RefObject<HTMLElement | null>;
  /** The bar stands in a row of its own. */
  narrow: boolean;
  /** Something is looked for: folded and earlier messages have to be there. */
  onFinding(on: boolean): void;
  /** Unfolds the earlier messages. */
  unfold: RefObject<() => void>;
}

/** Render it only when `canFind`. */
export function ThreadFind({ ctx, scroller, narrow, onFinding, unfold }: ThreadFindProps) {
  const commands = (ctx as { sdk?: { commands?: { on?(name: string, run: () => void): (() => void) | void } } } | undefined)?.sdk?.commands;
  const find = useTextFind!({
    root: scroller, within: WORDS, where, floating: !narrow,
    onCommand: (run) => commands?.on?.("find", run),
    onReveal: (element) => { if (element.closest("[hidden]")) flushSync(() => unfold.current()); },
  });
  const finding = find.open && find.query.trim() !== "";
  useEffect(() => { onFinding(finding); }, [finding, onFinding]);
  if (!find.open) return null;
  const Bar = FindBar!;
  return <Bar {...find.bar} placeholder="Find in this thread" placement={narrow ? "docked" : "floating"} />;
}
