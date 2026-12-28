// To-dos of the Applet the person is looking at (owner, 2026-12-27, TASK-1056): a line to write one in, and those there are.
// They follow the screen. A to-do is a ticket of the board that names the Applet in its `resources`.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { Check, ChevronRight, Link2, Plus } from "lucide-react";
import { Button, ResourceIcon } from "@rightplace/ui";
import type { AppletCtx } from "@rightplace/applet-sdk/v2";
import type { Task, TaskResourceRef } from "../compat/stageAtoms";
import { useBoundStageApi } from "../compat/useBoundStageApi";
import { call, refusal } from "../messages/messagesApi";
import { isFinishedStatus } from "../pages/stages/statusMeta";
import { ErrorNote } from "../lib/ErrorNote";
import { flat, Lines, Note, TicketRow, type Board } from "./BoardPages";
import type { InView, Seen } from "./useInView";

export const isAbout = (task: Pick<Task, "resources">, resourceId: string) => (task.resources ?? []).some((ref) => ref.resourceId === resourceId);
const linkTo = ({ resourceId, resourceType }: InView): TaskResourceRef => ({ resourceType, resourceId, items: [] });

/** The board's tickets about the Applet, the newest first. */
export const toDosOf = (board: Board, resourceId: string) => flat(board.tasks).filter((task) => isAbout(task, resourceId)).sort((a, b) => b.createdAt - a.createdAt || (b.number ?? 0) - (a.number ?? 0));

interface ToDoPageProps { ctx: AppletCtx; /** Null until it is read: one can write before. */ board: Board | null; error: unknown; seen: Seen; reload(): Promise<unknown>; onOpen(id: string): void; onError(text: string): void; field: Ref<HTMLInputElement> }
/** Written and not on the board yet. */
interface Written { id: string; title: string; about: string | null }

export function ToDoPage({ ctx, board, error, seen, reload, onOpen, onError, field }: ToDoPageProps) {
  const { updateTaskUnified } = useBoundStageApi();
  const [text, setText] = useState("");
  const [written, setWritten] = useState<readonly Written[]>([]);
  const [showDone, setShowDone] = useState(false);
  const here = typeof seen === "object" ? seen : null;
  const known = useMemo(() => new Map(flat(board?.stage.tasks ?? []).map((task) => [task.id, task])), [board]);
  // What the board has is drawn from the board, once its link is there too.
  useEffect(() => {
    const there = ({ id, about }: Written) => { const task = known.get(id); return !!task && (about === null || isAbout(task, about)); };
    setWritten((now) => (now.some(there) ? now.filter((one) => !there(one)) : now));
  }, [known]);
  const all = useMemo(() => (here && board ? toDosOf(board, here.resourceId) : []), [board, here]);
  const open = all.filter((task) => !isFinishedStatus(task.status)), done = all.filter((task) => isFinishedStatus(task.status));
  const waiting = written.filter(({ id, about }) => about === (here?.resourceId ?? null) && !all.some((task) => task.id === id));

  const add = () => {
    const title = text.trim();
    if (!title) return;
    // Its own id: a second try of the same line makes no second ticket.
    const one: Written = { id: crypto.randomUUID(), title, about: here?.resourceId ?? null };
    setWritten((now) => [one, ...now]);
    setText("");
    call(ctx, "addTask", { input: { id: one.id, title }, author: "You", authorKind: "user" }).then(async () => {
      if (here) {
        await call(ctx, "updateTask", { taskId: one.id, input: { resources: [linkTo(here)] }, author: "You", authorKind: "user" }).catch((cause) => {
          setWritten((now) => now.filter(({ id }) => id !== one.id));
          onError(refusal(cause, `“${title}” is on the board, but it could not be linked to ${here.name}. Open it there to link it.`));
        });
      }
      await reload();
    }, (cause) => {
      setWritten((now) => now.filter(({ id }) => id !== one.id));
      setText((now) => now || title);
      onError(refusal(cause, "The to-do could not be saved. Your text is kept."));
    });
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); add(); }
    if (event.key === "Escape" && text) { event.preventDefault(); setText(""); }
  };
  const turn = (task: Task) => {
    void updateTaskUnified("", "", task.id, { status: isFinishedStatus(task.status) ? "todo" : "done" }).then(() => reload(), (cause) => onError(refusal(cause, "The change could not be saved.")));
  };
  const row = (task: Task) => <TicketRow key={task.id} task={task} prefix={board?.stage.ticketPrefix} onOpen={onOpen} onTurn={turn} />;
  return (
    <div className="comp-task-widget__todo">
      <div className="comp-task-widget__write" style={{ height: "var(--toolbar-height)" }}>
        <Plus size={14} aria-hidden />
        <input ref={field} className="comp-task-widget__write-field" value={text} maxLength={500} placeholder="Add a to-do" aria-label={here ? `Add a to-do for ${here.name}` : "Add a to-do"}
          autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} onChange={(event) => setText(event.target.value)} onKeyDown={onKey} />
      </div>
      <div className="comp-task-widget__about" role="status">
        {here ? <><ResourceIcon resourceType={here.resourceType} size={14} /><span className="comp-task-widget__cut">{here.name}</span></>
          : seen === "nothing" ? <span>No Applet open: a to-do goes on the board</span>
          : seen === "unknown" ? <span>RightPlace does not tell Task which Applet is open: a to-do goes on the board</span> : null}
      </div>
      <div className="comp-task-widget__list">
        {waiting.map((one) => <div key={one.id} className="comp-task-widget__ticket comp-task-widget__ticket--waiting" aria-busy="true"><span className="comp-task-widget__check" /><span>{one.title}</span></div>)}
        {open.map(row)}
        {!board && (error != null ? <ErrorNote className="comp-task-widget__note" text="The to-dos could not be read. RightPlace tries again." error={error} /> : <Lines />)}
        {board && here && all.length + waiting.length === 0 && <Note>Nothing to do for {here.name}</Note>}
        {done.length > 0 && (
          <section className="comp-task-widget__status">
            <button type="button" className="comp-task-widget__section" aria-expanded={showDone} onClick={() => setShowDone(!showDone)}><ChevronRight size={14} aria-hidden /><span>Done</span><span className="comp-task-widget__count">{done.length}</span></button>
            {showDone && done.map(row)}
          </section>
        )}
      </div>
    </div>
  );
}

/** On an opened ticket: whether it is a to-do of the Applet in view, and a press to change that. */
export function LinkToView({ task, board, here, reload, onError }: { task: Task; board: Board; here: InView; reload(): Promise<unknown>; onError(text: string): void }) {
  const { updateTaskUnified } = useBoundStageApi();
  const on = isAbout(task, here.resourceId);
  const label = on ? `To-do of ${here.name}: press to unlink` : `Make it a to-do of ${here.name}`;
  const turn = () => {
    const resources = on ? task.resources.filter((ref) => ref.resourceId !== here.resourceId) : [...(task.resources ?? []), linkTo(here)];
    void updateTaskUnified("", board.stage.id, task.id, { resources }).then(() => reload(), (cause) => onError(refusal(cause, "The change could not be saved.")));
  };
  return <Button type="button" variant="ghost" size="icon-sm" className="comp-task-widget__link" title={label} aria-label={label} aria-pressed={on} onClick={turn}>{on ? <Check size={14} aria-hidden /> : <Link2 size={14} aria-hidden />}</Button>;
}
