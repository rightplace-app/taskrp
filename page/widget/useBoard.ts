import { useEffect, useRef } from "react";
import type { AppletCtx } from "@rightplace/applet-sdk/v2";
import type { Stage } from "../compat/stageAtoms";
import { useBoardValue } from "../lib/boardChanges";
import { call } from "../messages/messagesApi";
import { withoutArchived } from "../table/archive";
import type { GroupsState } from "../table/groups";
import type { Board } from "./BoardPages";

interface BoardRead { board: Board | null; error: unknown; reads: number }

/** The board as last read, and why the last read failed. What was read stays while another read fails. A large board is about
 *  1 MB and changes all the time while agents work, so it is read only while something of it is shown (`wanted`). */
export function useBoard(ctx: AppletCtx, wanted: boolean): BoardRead & { reload(): Promise<void> } {
  const last = useRef<Board | null>(null);
  const reads = useRef(0);
  const [read, reload] = useBoardValue<BoardRead>(ctx, ctx.resourceId, { board: null, error: null, reads: 0 }, async () => {
    if (!wanted) return { board: last.current, error: null, reads: reads.current };
    try {
      const [stage, groups] = await Promise.all([call<Stage>(ctx, "getStage", { texts: false }), call<GroupsState>(ctx, "listGroups", {})]);
      reads.current += 1;
      last.current = { stage, tasks: withoutArchived(stage.tasks), groups };
      return { board: last.current, error: null, reads: reads.current };
    } catch (error) {
      return { board: last.current, error, reads: reads.current };
    }
  });
  const before = useRef(wanted);
  useEffect(() => {
    if (before.current === wanted) return;
    before.current = wanted;
    if (wanted) void reload();
  }, [wanted, reload]);
  // A busy computer can take longer to read a large board than RightPlace waits (30 s): it is read again, less and less often.
  const failures = useRef(0);
  useEffect(() => {
    if (read.error === null) { failures.current = 0; return; }
    if (!wanted) return;
    const timer = setTimeout(() => void reload(), Math.min(5000 * 2 ** failures.current++, 60_000));
    return () => clearTimeout(timer);
  }, [read, wanted, reload]);
  return { ...read, reload };
}
