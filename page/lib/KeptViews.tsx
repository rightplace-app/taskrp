// The views of the board stay when another one is shown (owner, 2026-12-23): going back shows the view as it was left, at
// once, and what changed meanwhile comes in behind it. A view that is not shown is asleep (React's Activity, which RightPlace
// uses for its tabs): no effects, so it hears no keys, no drops and no changes of the board, and it is not rendered.
import * as React from "react";
import { useRef, type ReactNode } from "react";

const Activity = (React as { Activity?: typeof React.Activity }).Activity;
/** So many views stay; the one that was not shown for longest goes first. */
const MOST = 8;

export interface KeptViewsProps {
  /** Which view is shown: what it is and of what (a group, a pipeline). */
  shown: string;
  /** The shown view. Null while it is not known yet how to open it: one that is kept stays as it is. */
  children: ReactNode;
}

export function KeptViews({ shown, children }: KeptViewsProps) {
  /** In the order they were first opened: a view that moved in the page would lose its place and its frames. */
  const views = useRef(new Map<string, { node: ReactNode; used: number }>());
  const count = useRef(0);
  const kept = views.current;
  if (children) kept.set(shown, { node: children, used: ++count.current });
  else if (kept.has(shown)) kept.get(shown)!.used = ++count.current;
  while (kept.size > (Activity ? MOST : 1)) {
    kept.delete([...kept].reduce((oldest, view) => (view[1].used < oldest[1].used ? view : oldest))[0]);
  }
  return [...kept].map(([key, { node }]) => (
    <div key={key} className="stage-task-views__kept absolute inset-0" data-kept={key === shown ? "shown" : "asleep"} style={key === shown ? undefined : { display: "none" }}>
      {/* The same element as before: React does not render a view that is asleep again. */}
      {Activity ? <Activity mode={key === shown ? "visible" : "hidden"}>{node}</Activity> : node}
    </div>
  ));
}

/** Whether `el` is in a view that is not shown. */
export const isAsleep = (el: Element) => el.closest('[data-kept="asleep"]') !== null;
