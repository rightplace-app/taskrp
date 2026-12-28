import { useEffect, useRef } from "react";
import type { AppletCtx } from "@rightplace/applet-sdk/v2";
import type { Stage } from "../compat/stageAtoms";
import { useBoardValue } from "../lib/boardChanges";
import { call } from "../messages/messagesApi";
import { withoutArchived } from "../table/archive";
import type { GroupsState } from "../table/groups";
import type { Board } from "./BoardPages";

/** The board as last read, and why the last read failed. What was read stays while another read fails. A large board is about
 *  1 MB and changes all the time while agents work, so it is read only while something of it is shown (`wanted`). */
export function useBoard(ctx: AppletCtx, wanted: boolean): { board: Board | null; error: unknown } {
  const last = useRef<Board | null>(null);
  const [read, reload] = useBoardValue<{ board: Board | null; error: unknown }>(ctx, ctx.resourceId, { board: null, error: null }, async () => {
    if (!wanted) return { board: last.current, error: null };
    try {
      const [stage, groups] = await Promise.all([call<Stage>(ctx, "getStage", { texts: false }), call<GroupsState>(ctx, "listGroups", {})]);
      last.current = { stage, tasks: withoutArchived(stage.tasks), groups };
      return { board: last.current, error: null };
    } catch (error) {
      return { board: last.current, error };
    }
  });
  const before = useRef(wanted);
  useEffect(() => {
    if (before.current === wanted) return;
    before.current = wanted;
    if (wanted) void reload();
  }, [wanted, reload]);
  return read;
}
