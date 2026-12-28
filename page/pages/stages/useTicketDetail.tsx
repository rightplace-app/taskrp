// An opened ticket with everything one can do on it: its text with pictures and files, its properties, sub-tickets, relations,
// activity and attachments. The board's page and the Task widget show the same (owner, 2026-12-27); each says only where a
// click leads and what surrounds it.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import type { ContextMenuState } from "@rightplace/ui";
import { useAppletCtx } from "../../compat/appletCtx.js";
import type { Label, Stage, Task } from "../../compat/stageAtoms";
import type { EditorViewState } from "../../compat/TipTapEditor.js";
import { useBoundStageApi } from "../../compat/useBoundStageApi";
import { TaskDecisionsSection } from "../../decisions/TaskDecisionsSection";
import { importDrop, openStageFile, stageFileUrl } from "../../host.js";
import { useReadOnly } from "../../lib/readOnly";
import { registerAttachment, uploadFileToTask, type TaskAttachment } from "../../lib/taskAttachments";
import { useTaskText } from "../../lib/taskText";
import { ticketLabel } from "../../lib/ticketNumber";
import type { Pipeline } from "../../pipelines/pipelineTypes";
import { ALL_TASKS } from "../../table/buildRows";
import type { GroupsState } from "../../table/groups";
import { assigneesOf } from "./AssigneePicker";
import { useLiveMarkdownKit } from "./TaskContentEditor";
import { detailTrail, TaskDetailBreadcrumb } from "./TaskDetailBreadcrumb";
import TaskDetailEditor from "./TaskDetailEditor";
import { TaskRelationsSection } from "./TaskRelationsSection";
import "./task-detail.css";

const EMPTY_TASKS: Task[] = [];

function findTaskById(tasks: Task[], id: string): Task | null {
  for (const task of tasks) {
    if (task.id === id) return task;
    const found = findTaskById(task.children, id);
    if (found) return found;
  }
  return null;
}

export interface TicketDetailParams {
  focusedTaskId: string | null;
  stage: Stage | null;
  groupsState: GroupsState;
  activeRef: { projectId: string; stageId: string } | null;
  pipelines: Map<string, Pipeline>;
  labels: Label[];
  labelsMap: Record<string, Label>;
  reload(): unknown;
  /** The title while it is typed; undefined: as stored. */
  liveTitle: string | undefined;
  onLiveTitle(taskId: string, title: string): void;
  tab: string;
  onTabChange(tab: string): void;
  logVersion: number;
  commentCount: number;
  focusEntryId: string | null;
  /** A text that is typed and not stored yet: whoever leaves the ticket stores it first. */
  contentSaveTimerRef: RefObject<ReturnType<typeof setTimeout> | null>;
  pendingContentSaveRef: RefObject<(() => void) | null>;
  /** Scroll and cursor of the previous editor. */
  viewStates?: { get(taskId: string): EditorViewState | undefined; load(taskId: string): Promise<unknown>; save(taskId: string, state: EditorViewState): void };
  openTask(taskId: string): void;
  showTaskInGroup(groupId: string, taskId: string): void;
  /** The ticket's own number in its activity; left out, it shows the ticket in its group. */
  showSelf?(taskId: string): void;
  onOpenPipeline(id: string): void;
  onClose?: () => void;
  menuSlot?: ReactNode;
  onTaskCtxMenu(state: ContextMenuState): void;
  onNewLabel(taskId: string | null): void;
  onEditLabel(label: Label): void;
  onError(text: string): void;
  onCommentChange(): void;
  onAttachmentsChange(): void;
}

export function useTicketDetail({
  focusedTaskId, stage, groupsState, activeRef, pipelines, labels, labelsMap, reload, liveTitle, onLiveTitle, tab, onTabChange, logVersion, commentCount, focusEntryId,
  contentSaveTimerRef, pendingContentSaveRef, viewStates, openTask, showTaskInGroup, showSelf, onOpenPipeline, onClose, menuSlot, onTaskCtxMenu, onNewLabel, onEditLabel, onError,
  onCommentChange, onAttachmentsChange,
}: TicketDetailParams): { task: Task | null; detail: ReactNode } {
  const ctx = useAppletCtx();
  const readOnly = useReadOnly();
  const { updateTaskUnified, saveFileToStageUnified, resolveStageFilePathUnified } = useBoundStageApi();
  const knownAssignees = useMemo(() => assigneesOf(stage?.tasks ?? EMPTY_TASKS), [stage]);
  const focusedText = useTaskText(ctx, focusedTaskId);
  const focusedTask = useMemo(() => {
    const task = focusedTaskId && stage ? findTaskById(stage.tasks, focusedTaskId) : null;
    return task && focusedText !== undefined ? { ...task, content: focusedText } : task;
  }, [focusedTaskId, stage, focusedText]);

  // Prefetch the editor view state of the opened task into the in-memory map so it's ready on first render.
  useEffect(() => {
    if (focusedTask?.id) void viewStates?.load(focusedTask.id);
  }, [ctx, focusedTask?.id, viewStates?.load]);

  // Save task content from editor (debounced via onBlur or onChange)
  const handleContentChange = useCallback(
    (html: string) => {
      if (!focusedTaskId || !activeRef || readOnly) return;
      if (contentSaveTimerRef.current) clearTimeout(contentSaveTimerRef.current);
      const doSave = async () => {
        pendingContentSaveRef.current = null;
        await updateTaskUnified(activeRef.projectId, activeRef.stageId, focusedTaskId, { content: html });
        reload();
      };
      pendingContentSaveRef.current = doSave;
      contentSaveTimerRef.current = setTimeout(doSave, 500);
    },
    [focusedTaskId, activeRef, reload, readOnly],
  );

  // Exact display URL to saved relative path for editor serialization.
  const editorImagePaths = useRef(new Map<string, string>());
  // The Live Markdown editor from the UI kit (as in Docs); null on an older Core UI.
  const markdownKit = useLiveMarkdownKit();

  // ── Image handling for TipTapEditor (task detail) ──
  const handleEditorImage = useCallback(async (file: File): Promise<string | null> => {
    if (!activeRef || readOnly) return null;
    const ext = file.name.split(".").pop()?.toLowerCase() || "png";
    const filename = `img-${Date.now()}.${ext}`;
    const buf = new Uint8Array(await file.arrayBuffer());
    const relPath = await saveFileToStageUnified(activeRef.projectId, activeRef.stageId, filename, buf);
    // Surface body images in the Attachment tab too.
    if (focusedTaskId) {
      await registerAttachment(ctx, {
        taskId: focusedTaskId, name: file.name, relPath,
        mime: file.type || "image/png", size: file.size,
      });
      onAttachmentsChange();
    }
    const url = await stageFileUrl(relPath);
    editorImagePaths.current.set(url, relPath);
    return url;
  }, [activeRef, ctx, focusedTaskId, onAttachmentsChange, readOnly]);

  const handleEditorNativeDrop = useCallback(async (receiptId: string, names: string[]) => {
    if (!activeRef || !focusedTaskId || readOnly) return [];
    let imported: Array<{ relativePath: string; name: string; byteLength: number }>;
    try {
      imported = await importDrop(receiptId);
    } catch (error) {
      onError(String(error));
      return [];
    }
    void names;
    const output: Array<{ url?: string; file?: { relPath: string; name: string; size: number; mime: string } }> = [];
    try {
      for (const item of imported) {
        const name = item.name;
        const image = /\.(png|jpe?g|gif|webp|bmp|avif|svg)$/i.test(name);
        const mime = image ? `image/${name.split(".").pop()?.toLowerCase() || "png"}` : "application/octet-stream";
        await registerAttachment(ctx, { taskId: focusedTaskId, name, relPath: item.relativePath, mime, size: item.byteLength });
        if (image) {
          const url = await stageFileUrl(item.relativePath);
          editorImagePaths.current.set(url, item.relativePath);
          output.push({ url });
        } else {
          output.push({ file: { relPath: item.relativePath, name, size: item.byteLength, mime } });
        }
      }
    } catch (error) {
      onError(String(error));
      return output;
    }
    onAttachmentsChange();
    return output;
  }, [activeRef, focusedTaskId, ctx, onAttachmentsChange, resolveStageFilePathUnified, readOnly]);

  // Web drag-drop of a non-image file → upload (hash-dedup) + register, return chip meta.
  const handleEditorFileDrop = useCallback(async (file: File) => {
    if (!activeRef || !focusedTaskId || readOnly) return null;
    const att = await uploadFileToTask(ctx, { taskId: focusedTaskId, projectId: activeRef.projectId, stageId: activeRef.stageId, file });
    onAttachmentsChange();
    return { relPath: att.relPath, name: att.name, size: att.size, mime: att.mime };
  }, [activeRef, focusedTaskId, ctx, onAttachmentsChange, readOnly]);

  // Insert a stored attachment into the task body (image → <img>, other → file-chip).
  const handleInsertAttachment = useCallback((att: TaskAttachment) => {
    if (!focusedTaskId || !activeRef) return;
    // Not read yet: adding to it would replace what is there.
    if (focusedTask?.content === undefined) return;
    const current = focusedTask.content;
    if (markdownKit) {
      const line = att.mime.startsWith("image/") ? `![${att.name}](${att.relPath})` : `[${att.name}](${att.relPath})`;
      void updateTaskUnified(activeRef.projectId, activeRef.stageId, focusedTaskId, { content: current ? `${current.trimEnd()}\n\n${line}` : line }).then(reload);
      return;
    }
    const block = att.mime.startsWith("image/")
      ? `<img src="${att.relPath}" alt="${att.name}">`
      : `<div data-file-block data-rel-path="${att.relPath}" data-name="${att.name}" data-size="${att.size}" data-mime="${att.mime}"></div>`;
    void updateTaskUnified(activeRef.projectId, activeRef.stageId, focusedTaskId, { content: current + block }).then(reload);
  }, [focusedTaskId, activeRef, focusedTask?.content, reload, markdownKit]);

  const unresolveImageSrc = useCallback((src: string): string => {
    const relativePath = editorImagePaths.current.get(src);
    if (relativePath) return relativePath;
    if (src.startsWith("asset://") || /^https?:\/\/asset\.localhost\//i.test(src)) {
      onError("Unable to save an image without its board file path.");
      throw new Error("stage_image_path_unavailable");
    }
    return src;
  }, []);

  // Resolve relative image paths in task content to asset:// URLs for display
  const resolveContentImages = useCallback(async (html: string): Promise<string> => {
    if (!html || !activeRef) return html;
    const imgRegex = /src="(files\/[^"]+)"/g;
    const matches = [...html.matchAll(imgRegex)];
    if (matches.length === 0) return html;
    let resolved = html;
    for (const m of matches) {
      const relPath = m[1];
      try {
        const assetUrl = await stageFileUrl(relPath);
        editorImagePaths.current.set(assetUrl, relPath);
        resolved = resolved.replace(`src="${relPath}"`, `src="${assetUrl}"`);
      } catch { /* skip unresolvable */ }
    }
    return resolved;
  }, [activeRef]);

  const [resolvedTaskContent, setResolvedTaskContent] = useState<string>("");
  const lastResolvedKeyRef = useRef<string>("");
  useEffect(() => {
    const taskContent = focusedTask?.content || "";
    const taskId = focusedTask?.id || null;
    const key = `${taskId}::${taskContent.length}`;
    if (key === lastResolvedKeyRef.current) return;
    lastResolvedKeyRef.current = key;
    if (!taskContent || !taskContent.includes('src="files/')) {
      setResolvedTaskContent(taskContent);
      return;
    }
    let cancelled = false;
    resolveContentImages(taskContent).then((html) => {
      if (!cancelled) setResolvedTaskContent(html);
    });
    return () => { cancelled = true; };
  }, [focusedTask?.id, focusedTask?.content, resolveContentImages]);

  const detailTrailOf = useMemo(
    () => (focusedTaskId && stage ? detailTrail(stage.tasks, focusedTaskId, groupsState) : null),
    [focusedTaskId, stage, groupsState],
  );

  const detail = focusedTask && activeRef ? (
    <TaskDetailEditor
      breadcrumb={detailTrailOf && (
        <TaskDetailBreadcrumb trail={detailTrailOf} onGroup={(groupId) => showTaskInGroup(groupId, focusedTask.id)} onTask={openTask} />
      )}
      contentEditor={{
        kit: markdownKit,
        stateId: `rp:taskLive:${ctx.resourceId}:${focusedTask.id}`,
        onChange: handleContentChange,
        onImage: handleEditorImage,
        fileUrl: stageFileUrl,
        rememberImage: (url, relPath) => { editorImagePaths.current.set(url, relPath); },
        unresolveImageSrc,
        onNativeDrop: handleEditorNativeDrop,
        readOnly,
      }}
      relationsSlot={stage ? (
        <>
        <TaskDecisionsSection ctx={ctx} resourceId={ctx.resourceId} taskId={focusedTask.id} ticketPrefix={stage.ticketPrefix}
          onOpenPipeline={onOpenPipeline} />
        <TaskRelationsSection
          task={focusedTask}
          stage={stage}
          pipelines={pipelines}
          ticketOf={(task) => ticketLabel(stage.ticketPrefix, task.number)}
          onOpenTask={openTask}
          onSelectPipeline={onOpenPipeline}
        />
        </>
      ) : null}
      onOpenTask={openTask}
      logWhere={{
        ticket: ticketLabel(stage?.ticketPrefix, focusedTask.number),
        group: detailTrailOf?.group ?? null,
        parent: detailTrailOf?.parents.at(-1) ?? null,
        onGroup: (groupId) => showTaskInGroup(groupId, focusedTask.id),
        onTask: (taskId) => taskId === focusedTask.id ? showSelf ? showSelf(taskId) : showTaskInGroup(detailTrailOf?.group?.id ?? ALL_TASKS, taskId) : openTask(taskId),
      }}
      ticketOf={(task) => ticketLabel(stage?.ticketPrefix, task.number)}
      commentCount={commentCount}
      knownAssignees={knownAssignees}
      ticketId={ticketLabel(stage?.ticketPrefix, focusedTask.number)}
      onCopyTicketId={() => {
        const label = ticketLabel(stage?.ticketPrefix, focusedTask.number);
        if (label) void Promise.resolve(ctx.sdk.clipboard?.write(label)).catch(() => {});
      }}
      task={focusedTask}
      projectId={activeRef.projectId}
      stageId={activeRef.stageId}
      titleValue={liveTitle ?? focusedTask.title}
      onTitleChange={(v) => {
        if (!focusedTaskId) return;
        onLiveTitle(focusedTaskId, v);
      }}
      onTitleBlur={async () => {
        if (!focusedTaskId || !activeRef) return;
        const val = liveTitle;
        if (val !== undefined && val.trim() !== focusedTask.title) {
          await updateTaskUnified(activeRef.projectId, activeRef.stageId, focusedTaskId, { title: val.trim() });
          reload();
        }
      }}
      onClose={onClose}
      menuSlot={menuSlot}
      reload={reload}
      labels={labels}
      labelsMap={labelsMap}
      onTaskCtxMenu={onTaskCtxMenu}
      onNewLabel={() => onNewLabel(focusedTaskId)}
      onEditLabel={onEditLabel}
      tab={tab}
      onTabChange={onTabChange}
      resolvedContent={resolvedTaskContent}
      onContentChange={(html) => handleContentChange(html)}
      onImage={handleEditorImage}
      onNativeDrop={handleEditorNativeDrop}
      onFileDrop={handleEditorFileDrop}
      unresolveImageSrc={unresolveImageSrc}
      openFile={async (relPath) => {
        if (!activeRef) return;
        await openStageFile(relPath);
      }}
      initialViewState={viewStates?.get(focusedTask.id)}
      onViewStateChange={(vs) => viewStates?.save(focusedTask.id, vs)}
      onCommentChange={onCommentChange}
      logVersion={logVersion}
      focusEntryId={focusEntryId}
      onInsertAttachment={handleInsertAttachment}
      onAttachmentsChange={onAttachmentsChange}
    />
  ) : null;
  return { task: focusedTask, detail };
}
