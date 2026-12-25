// A view's own controls (Calendar: range, month, Today, No date; Gantt: zoom,
// Today, the count). The board's main bar has a place for them, so a view shows
// one bar of controls, not two. Without that place (a view drawn on its own)
// they stand in the view's own bar, as before.
import type { ReactNode } from "react";
import { createPortal } from "react-dom";

export function ViewControls({ host, className, children }: {
  /** The main bar's place for the view's controls, when there is one. */
  host?: HTMLElement | null;
  /** The view's own bar, used without a host. */
  className: string;
  children: ReactNode;
}) {
  if (host) return createPortal(children, host);
  return <div className={className} style={{ height: "var(--toolbar-height)" }}>{children}</div>;
}
