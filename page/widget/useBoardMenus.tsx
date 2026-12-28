// The menus of the board's groups and tickets in the widget: the same items as on the board (owner, 2026-12-27), and what
// they do here. The windows they open are in `windows`.
import { useCallback, useEffect, useMemo, useState, type MouseEvent, type ReactNode } from "react";
import { useConfirm, type ContextMenuItem, type ContextMenuState } from "@rightplace/ui";
import type { AppletCtx } from "@rightplace/applet-sdk/v2";
import { useCopyContext } from "../compat/copyContext";
import type { Label, Task } from "../compat/stageAtoms";
import { ticketLabel } from "../lib/ticketNumber";
import { offerMessageAbout } from "../messages/messageAbout";
import { refusal } from "../messages/messagesApi";
import { STATUS_OPTIONS } from "../pages/stages/statusMeta";
import { useLabelModal } from "../pages/stages/useLabelModal";
import { CreatePipelineDialog, type PipelineSource } from "../pipelines/CreatePipelineDialog";
import { DEFAULT_GROUP } from "../table/buildRows";
import { confirmGroupDelete, confirmTaskDelete } from "../table/confirmDelete";
import { groupMenu } from "../table/groupMenu";
import { deletionTarget, EMPTY_GROUPS, groupIdOfRoot, type TaskGroup } from "../table/groups";
import { useResourceDbStore } from "../table/ResourceDbStore";
import { ticketMenu } from "../table/ticketMenu";
import { flat, type Board } from "./BoardPages";
import { drillMenu } from "./drillMenu";
import { openNewMessage } from "./NewMessage";

interface BoardMenusParams {
  ctx: AppletCtx; board: Board | null; labels: Label[];
  reload(): Promise<unknown>; reloadLabels(): unknown;
  show(menu: ContextMenuState): void; openTicket(id: string): void; openPipeline(id: string): void; onError(text: string): void;
}

export interface BoardMenus {
  onTicketMenu(task: Task, event: MouseEvent): void;
  onGroupMenu(group: TaskGroup, event: MouseEvent): void;
  /** The group whose name is being changed. */
  renaming: string | null;
  /** Null: it keeps its name. */
  onRename(groupId: string, title: string | null): void;
  windows: ReactNode;
}

export function useBoardMenus({ ctx, board, labels, reload, reloadLabels, show, openTicket, openPipeline, onError }: BoardMenusParams): BoardMenus {
  const activeRef = useMemo(() => ({ projectId: ctx.projectId ?? "", stageId: board?.stage.id ?? "" }), [ctx.projectId, board?.stage.id]);
  const store = useResourceDbStore(activeRef.projectId, activeRef.stageId);
  const confirm = useConfirm();
  const { copyTask, copyGroup } = useCopyContext();
  const labelModal = useLabelModal({ activeRef, stage: board?.stage ?? null, reload, reloadLabels });
  const [pipeline, setPipeline] = useState<PipelineSource | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  // "Send message about this": written in a window over the app, as a new message is.
  useEffect(() => (ctx.sdk.ui?.openAppletModal ? offerMessageAbout(ctx, (about) => openNewMessage(ctx, about)) : undefined), [ctx]);
  const groups = store.groups!;

  /** Does it and shows the board as it is then; a refusal is said. */
  const run = useCallback((work: () => Promise<unknown>) => work().then(() => reload(), (cause) => onError(refusal(cause, `The change could not be saved. ${cause instanceof Error ? cause.message : ""}`.trim()))), [reload, onError]);
  const open = (event: MouseEvent, items: ContextMenuItem[]) => {
    event.preventDefault();
    show(drillMenu({ x: event.clientX, y: event.clientY, items }, show));
  };

  const onTicketMenu = (task: Task, event: MouseEvent) => {
    if (!board) return;
    const parent = flat(board.stage.tasks).find((one) => one.children.some((child) => child.id === task.id));
    open(event, ticketMenu(task, {
      ctx, copy: copyTask, pipelineActions: { start: setPipeline }, statuses: STATUS_OPTIONS, labels, groupsState: board.groups, parentId: parent?.id ?? null,
      change: (patch) => run(() => store.updateTask(task.id, patch)),
      addTask: (parentId, afterId = null) => run(async () => {
        const group = parentId ? DEFAULT_GROUP.id : groupIdOfRoot(board.groups, task.id);
        const created = await store.addTask({ title: "", parentId, afterId, ...(group === DEFAULT_GROUP.id ? {} : { groupId: group }) });
        // It opens to be named, once the board has it.
        await reload();
        openTicket(created.id);
      }),
      onNewLabel: () => labelModal.openNew(task.id),
      moveTask: (taskId, groupId) => run(() => groups.moveTaskToGroup(taskId, groupId)),
      remove: async () => { if (await confirmTaskDelete(confirm, task)) await run(() => store.deleteTask(task.id)); },
    }));
  };

  const onGroupMenu = (group: TaskGroup, event: MouseEvent) => {
    if (!board) return;
    open(event, groupMenu(group.id, {
      ctx, groupsState: board.groups, copy: () => copyGroup(group.id, group.title),
      startPipeline: () => setPipeline({ groupIds: [group.id], title: group.title }),
      rename: () => setRenaming(group.id),
      remove: async () => {
        const moveTo = deletionTarget(board.groups ?? EMPTY_GROUPS, group.id);
        if (moveTo && await confirmGroupDelete(confirm, group.title, moveTo.title)) await run(() => groups.deleteGroup(group.id));
      },
    }));
  };
  const onRename = (groupId: string, title: string | null) => {
    setRenaming(null);
    if (title?.trim()) void run(() => groups.renameGroup(groupId, title));
  };

  const windows = (
    <>
      {labelModal.modal}
      {pipeline && board && (
        <CreatePipelineDialog source={pipeline} stage={board.stage} ticketOf={(task) => ticketLabel(board.stage.ticketPrefix, task.number)} onClose={() => setPipeline(null)}
          onSaved={(id) => { setPipeline(null); openPipeline(id); }} />
      )}
    </>
  );
  return { onTicketMenu, onGroupMenu, renaming, onRename, windows };
}
