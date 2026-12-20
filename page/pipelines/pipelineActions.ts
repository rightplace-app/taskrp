// "Start pipeline" in every ticket menu (Table, List, Board, Graph) and group menu:
// the board page provides the action, the menus only read it.
import { createContext, useContext } from "react";
import { Archive, Play, Trash2 } from "lucide-react";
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
  return actions ? [{ label: "Start pipeline", icon: Play, onAction: () => actions.start(source) }] : [];
}

interface PipelineRemoval {
  archivePipeline(id: string): Promise<unknown>;
  deletePipeline(id: string): Promise<unknown>;
}

type Confirm = (options: { title: string; description: string; confirmLabel: string; cancelLabel: string; variant?: "warning" }) => Promise<boolean>;

/**
 * Archive and Delete for a pipeline (sidebar row menu and the panel): a running or paused one
 * says it must be paused or canceled first. Delete asks first and never touches the tickets.
 */
export function pipelineRemovalItems(
  pipeline: { id: string; title: string; state: string },
  api: PipelineRemoval,
  confirm: Confirm,
  onDone: (archivedOrDeleted: "archived" | "deleted") => void,
  onError: (message: string) => void,
): ContextMenuItem[] {
  const active = pipeline.state === "running" || pipeline.state === "paused";
  const run = (work: Promise<unknown>, what: "archived" | "deleted") => void work.then(() => onDone(what)).catch((cause) => onError(String(cause)));
  return [
    {
      label: active ? "Archive (pause or cancel it first)" : "Archive", icon: Archive, disabled: active,
      onAction: () => run(api.archivePipeline(pipeline.id), "archived"),
    },
    {
      label: active ? "Delete (pause or cancel it first)" : "Delete", icon: Trash2, danger: !active, disabled: active,
      onAction: () => void confirm({
        title: `Delete “${pipeline.title}”?`,
        description: "The pipeline, its steps and its history are removed. Its tickets stay as they are.",
        confirmLabel: "Delete pipeline",
        cancelLabel: "Keep it",
        variant: "warning",
      }).then((ok) => { if (ok) run(api.deletePipeline(pipeline.id), "deleted"); }),
    },
  ];
}
