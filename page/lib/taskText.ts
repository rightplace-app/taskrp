import { useBoardValue } from "./boardChanges";

const RETRY_MS = 1000;
type MethodCtx = { resourceId?: string | null; methods: Record<string, (p: unknown) => Promise<unknown>> };

/** The text of the opened ticket, read by itself and again on every change of the board; undefined until it is known.
 *  Unknown is not empty: an editor that opened on it would store an empty text over the real one. */
export function useTaskText(ctx: unknown, taskId: string | null | undefined): string | undefined {
  const { resourceId, methods } = ctx as MethodCtx;
  const [read] = useBoardValue<{ taskId: string; content: string } | null>(ctx, taskId ? `${resourceId}:${taskId}` : null, null, async () => {
    if (!taskId) return null;
    const text = () => methods["@rightplace/task.getTaskText"]({ resourceId, taskId }) as Promise<{ content: string | null }>;
    // One refused read must not leave the ticket without its text until the board changes.
    const { content } = await text().catch(() => new Promise((done) => setTimeout(done, RETRY_MS)).then(text));
    return { taskId, content: content ?? "" };
  });
  return read && read.taskId === taskId ? read.content : undefined;
}
