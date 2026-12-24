// RightPlace's own tooltip (HeaderTooltip from @rightplace/ui) instead of the system's. A Core UI without that export shows
// what it is about without one.
import type { ComponentType, ReactNode } from "react";
import * as RPUI from "@rightplace/ui";

export interface TipProps { label: string; /** Muted, under the label. */ description?: string; className?: string; children: ReactNode }

const HeaderTooltip = Reflect.get(RPUI, "HeaderTooltip") as ComponentType<TipProps> | undefined;

export function Tip(props: TipProps) {
  return HeaderTooltip ? <HeaderTooltip {...props} /> : <span className={props.className}>{props.children}</span>;
}
