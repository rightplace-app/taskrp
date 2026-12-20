// "Start pipeline from here" in every ticket menu (Table, List, Board, Graph) and group menu:
// the board page provides the action, the menus only read it.
import { createContext, useContext } from "react";
import { Play } from "lucide-react";
import type { ContextMenuItem } from "@rightplace/ui";
import type { PipelineSource } from "./CreatePipelineDialog";

export interface PipelineActions {
  start(source: PipelineSource): void;
}

export const PipelineActionsContext = createContext<PipelineActions | null>(null);

export function usePipelineActions(): PipelineActions | null {
  return useContext(PipelineActionsContext);
}

/** The menu item, or nothing when the board offers no pipelines. */
export function startPipelineItem(actions: PipelineActions | null, source: PipelineSource): ContextMenuItem[] {
  return actions ? [{ label: "Start pipeline from here", icon: Play, onAction: () => actions.start(source) }] : [];
}
