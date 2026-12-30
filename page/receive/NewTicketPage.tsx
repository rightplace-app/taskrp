// The window "Add to Task" opens over another Applet's page (rightplace-project,
// docs/proposals/2026-12-30-registered-actions-in-applet-menus.md, section 5). RightPlace hands over the items once; the person
// picks the board and the group, edits the title and the text, and presses Add. What the item says is somebody else's text: it
// fills two fields, and nothing is made before the press.
import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Button, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Textarea } from "@rightplace/ui";
import { getAppletUiState, setAppletUiState, type AppletCtx, type DataItem, type DataSource } from "@rightplace/applet-sdk/v2";
import { ErrorNote } from "../lib/ErrorNote";
import { EMPTY_GROUPS, listGroups, type GroupsState } from "../table/groups";
import { Lines, Note } from "../widget/BoardPages";
import { BoardSelect } from "../widget/BoardSelect";
import type { BoardChoice } from "../widget/BoardTree";
import { BOARD_KEY, readBoards } from "../widget/TaskWidget";
import "./receive.css";

/** `applet.json::dataTypes`, the action's id. */
const RECEIVE_PATH = "receive/addToTask";
export const isReceivePath = (tabPath: string | undefined) => tabPath?.split("?", 1)[0] === RECEIVE_PATH;

/** The board the last ticket of this window went to, on this device. */
const LAST_BOARD_KEY = "rp:taskReceiveBoard";
/** As the backend cuts it (`from_data.rs`). */
const TITLE_MAX = 120;
/** Refusals before the person sees one: after 1, 2 and 4 seconds (as the widget; the page can be there before its permissions). */
const QUIET_TRIES = 3;

interface Received { items: DataItem[]; source: DataSource }
interface Made { label?: string; open?: string }
interface DataTypes { received?(): Promise<Received | null>; answer?(made: Made): Promise<void> }
const dataTypesOf = (ctx: AppletCtx) => (ctx.sdk as { dataTypes?: DataTypes }).dataTypes;

async function patiently<T>(ask: () => Promise<T>): Promise<T> {
  for (let tries = 0; ; tries += 1) {
    try { return await ask(); } catch (error) {
      if (tries >= QUIET_TRIES) throw error;
      await new Promise((done) => setTimeout(done, 1000 * 2 ** tries));
    }
  }
}

/** RightPlace gives the items once, and React can look twice. */
const given = new WeakMap<object, Promise<Received | null>>();
function receivedOnce(ctx: AppletCtx): Promise<Received | null> {
  let answer = given.get(ctx);
  if (!answer) given.set(ctx, answer = patiently(async () => await dataTypesOf(ctx)?.received?.() ?? null));
  return answer;
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, TITLE_MAX);
const textOf = (item: DataItem) => item.markdown?.trim() || (typeof item.value === "string" ? item.value.trim() : "");
const isReadOnlyRefusal = (error: unknown) => String(error instanceof Error ? error.message : error).includes("resource_read_only");

interface Start { received: Received | null; boards: BoardChoice[]; board: string | undefined }

export function NewTicketPage({ ctx }: { ctx: AppletCtx }) {
  const [start, setStart] = useState<Start | null>(null);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    let live = true;
    const saved = (key: string) => getAppletUiState<string | null>(ctx, key, null).catch(() => null);
    Promise.all([receivedOnce(ctx), patiently(() => readBoards(ctx)), saved(LAST_BOARD_KEY), saved(BOARD_KEY)]).then(([received, boards, last, widget]) => {
      const known = [last, widget].find((id) => boards.some((board) => board.id === id));
      if (live) setStart({ received, boards, board: known ?? boards[0]?.id });
    }, (cause) => { if (live) setError(cause ?? "unknown"); });
    return () => { live = false; };
  }, [ctx]);
  return (
    <section className="comp-task-receive" aria-label="New ticket">
      {error != null ? <ErrorNote className="comp-task-receive__note" text="The ticket window could not be opened." error={error} />
        : !start ? <Lines />
        : !start.received?.items.length ? <Note>Open this from another Applet's menu.</Note>
        : !start.board ? <Note>There is no Task board yet. Make one first, then add this again.</Note>
        : <NewTicket ctx={ctx} received={start.received} boards={start.boards} first={start.board} />}
    </section>
  );
}

function NewTicket({ ctx, received, boards: found, first }: { ctx: AppletCtx; received: Received; boards: BoardChoice[]; first: string }) {
  const [item, ...more] = received.items;
  const [boards, setBoards] = useState(found);
  const [board, setBoard] = useState(first);
  /** Of `board`; null until they are read. */
  const [groups, setGroups] = useState<GroupsState | null>(null);
  const [group, setGroup] = useState("");
  const [title, setTitle] = useState(() => oneLine(item.label || received.source.title || textOf(item)));
  const [text, setText] = useState(() => textOf(item));
  const [adding, setAdding] = useState(false);
  const [problem, setProblem] = useState<{ text: string; error: unknown } | null>(null);
  /** The ticket is there, and RightPlace did not close the window. */
  const [made, setMade] = useState<Made | null>(null);
  /** Two presses can come before the button is drawn as off. */
  const busy = useRef(false);

  useEffect(() => {
    let live = true;
    setGroups(null);
    setGroup("");
    // A board whose groups cannot be read takes the ticket where a new one goes.
    Promise.resolve(ctx.methods["@rightplace/task.listGroups"]({ resourceId: board })).then((read) => { if (live) setGroups(read as GroupsState); }, () => { if (live) setGroups(EMPTY_GROUPS); });
    return () => { live = false; };
  }, [ctx, board]);
  const reload = useCallback(() => { readBoards(ctx).then(setBoards, () => {}); }, [ctx]);
  const choices = groups ? listGroups(groups) : [];
  /** Where a new ticket goes when no group is named. */
  const home = choices[0]?.id ?? "";
  const ready = title.trim() !== "" && groups !== null && !adding && !made;

  const add = async () => {
    if (!ready || busy.current) return;
    busy.current = true;
    setAdding(true);
    setProblem(null);
    const words = text.trim();
    let done: Made;
    try {
      done = await ctx.methods["@rightplace/task.createFromData"]({
        resourceId: board, ...(group && group !== home ? { groupId: group } : {}), source: received.source,
        // The value too: without words in `markdown` it would come back as the text.
        items: [{ ...item, label: title.trim(), markdown: words, value: words }, ...more],
      }) as Made;
    } catch (error) {
      setProblem({ text: isReadOnlyRefusal(error) ? "You can only read this board. Choose another one." : "The ticket was not made.", error });
      busy.current = false;
      setAdding(false);
      return;
    }
    // From here on another press would make a second ticket.
    setMade(done);
    setAdding(false);
    void setAppletUiState(ctx, LAST_BOARD_KEY, board).catch(() => {});
    await dataTypesOf(ctx)?.answer?.({ label: done.label, open: done.open }).catch((error) => console.warn("[task] the window was not closed:", error));
  };
  const submit = (event: FormEvent) => { event.preventDefault(); void add(); };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) { event.preventDefault(); void add(); }
  };

  if (made) {
    return (
      <div className="comp-task-receive__made" role="status">
        <p>{made.label ?? "The ticket was made."}</p>
        {made.open && <Button type="button" variant="outline" onClick={() => void Promise.resolve(ctx.sdk.openExternal?.(made.open!)).catch(() => {})}>Open</Button>}
      </div>
    );
  }
  return (
    <form className="comp-task-receive__form" onSubmit={submit} onKeyDown={onKeyDown}>
      <div className="comp-task-receive__place">
        <div className="comp-task-receive__field"><span className="comp-task-receive__name">Board</span>
          <BoardSelect boards={boards} board={boards.find((one) => one.id === board) ?? found.find((one) => one.id === board)!} onBoard={(id) => { setBoard(id); setProblem(null); }} onOpen={reload} />
        </div>
        <div className="comp-task-receive__field"><span className="comp-task-receive__name">Group</span>
          <Select value={group || home} onValueChange={setGroup} disabled={choices.length < 2}>
            <SelectTrigger className="comp-task-receive__group" aria-label="Group"><SelectValue placeholder="…" /></SelectTrigger>
            <SelectContent>{choices.map((one) => <SelectItem key={one.id} value={one.id}>{one.title}</SelectItem>)}</SelectContent>
          </Select>
        </div>
      </div>
      <label className="comp-task-receive__field"><span className="comp-task-receive__name">Title</span>
        <Input autoFocus className="comp-task-receive__title" value={title} maxLength={TITLE_MAX} onChange={(event) => setTitle(event.target.value)} />
      </label>
      <label className="comp-task-receive__field comp-task-receive__field--text"><span className="comp-task-receive__name">Text</span>
        <Textarea className="comp-task-receive__text" value={text} onChange={(event) => setText(event.target.value)} />
      </label>
      {more.length > 0 && <p className="comp-task-receive__more">{more.length === 1 ? "One more item becomes a ticket of its own." : `${more.length} more items become tickets of their own.`}</p>}
      {problem && <ErrorNote className="comp-task-receive__note" text={problem.text} error={problem.error} />}
      <div className="comp-task-receive__actions"><Button type="submit" disabled={!ready}>{adding ? "Adding…" : "Add"}</Button></div>
    </form>
  );
}
