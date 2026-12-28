// Which board the widget shows: RightPlace's own dropdown of Resources with a search field on top (owner, 2026-12-28), in the
// bar and standing on the first page. A RightPlace whose Core UI does not have it yet shows the widget's own menu.
import { ChevronDown } from "lucide-react";
import * as RightPlaceUI from "@rightplace/ui";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@rightplace/ui";
import { BOARD_TYPE, BoardTree, MenuRow, type BoardChoice } from "./BoardTree";

// Taken from the whole module: a page that imports a name an older Core UI does not have would not load at all there.
const { ResourceSelect, ResourceList } = RightPlaceUI as Partial<Pick<typeof RightPlaceUI, "ResourceSelect" | "ResourceList">>;

const choices = (boards: readonly BoardChoice[]) => boards.map(({ id, name, projectId, project }): RightPlaceUI.ResourceChoice => ({ id, name, type: BOARD_TYPE, projectId, projectName: project }));
const WORDS = { "aria-label": "Board", searchPlaceholder: "Search boards" };

interface BoardSelectProps { boards: readonly BoardChoice[]; board: BoardChoice; onBoard(id: string): void; /** The menu opens: a good moment to read the boards again. */ onOpen(): void }

/** The board's name in the bar; pressed, the others to choose from. */
export function BoardSelect({ boards, board, onBoard, onOpen }: BoardSelectProps) {
  const onOpenChange = (open: boolean) => { if (open) onOpen(); };
  if (ResourceSelect) return <ResourceSelect resources={choices(boards)} value={board.id} onValueChange={onBoard} onOpenChange={onOpenChange} {...WORDS} />;
  return (
    <DropdownMenu onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <button type="button" className="comp-task-widget__board" title={board.name}><span className="comp-task-widget__cut">{board.name}</span><ChevronDown size={14} aria-hidden /></button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="comp-task-widget__menu">
        <BoardTree boards={boards} current={board.id} onBoard={onBoard} Row={MenuRow} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** All boards on the first page, before one is chosen. */
export function BoardList({ boards, onBoard }: Pick<BoardSelectProps, "boards" | "onBoard">) {
  if (ResourceList) return <ResourceList resources={choices(boards)} onValueChange={onBoard} {...WORDS} className="comp-task-widget__boards" />;
  return <div className="comp-task-widget__list"><BoardTree boards={boards} onBoard={onBoard} /></div>;
}
