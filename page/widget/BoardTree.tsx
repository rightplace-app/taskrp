// The boards under their projects, to choose one: a tree whose projects open and close. The same in the menu at the top of the
// widget and on its first page, in a RightPlace without its own dropdown of Resources (BoardSelect.tsx).
import { useMemo, useState, type ComponentType, type ReactNode } from "react";
import { Check, ChevronRight } from "lucide-react";
import { DropdownMenuItem } from "@rightplace/ui";

export const BOARD_TYPE = "rightplace.task.item";
export interface BoardChoice { id: string; name: string; projectId: string; project: string | null }
interface Project { id: string; name: string; boards: BoardChoice[] }

/** By name, the boards of a project too. */
export function byProject(boards: readonly BoardChoice[]): Project[] {
  const projects = new Map<string, Project>();
  for (const board of [...boards].sort((a, b) => a.name.localeCompare(b.name))) {
    const project = projects.get(board.projectId) ?? { id: board.projectId, name: board.project ?? "Other", boards: [] };
    project.boards.push(board);
    projects.set(board.projectId, project);
  }
  return [...projects.values()].sort((a, b) => a.name.localeCompare(b.name));
}

interface RowProps { className: string; expanded?: boolean; current?: boolean; rp?: Record<string, string>; onPress(): void; /** The menu stays open. */ stays?: boolean; children: ReactNode }

const PageRow = ({ className, expanded, current, rp, onPress, children }: RowProps) => (
  <button type="button" className={className} aria-expanded={expanded} aria-current={current ? "true" : undefined} onClick={onPress} {...rp}>{children}</button>
);
export const MenuRow = ({ className, expanded, current, rp, onPress, stays, children }: RowProps) => (
  <DropdownMenuItem className={className} aria-expanded={expanded} aria-current={current ? "true" : undefined} onSelect={(event) => { if (stays) event.preventDefault(); onPress(); }} {...rp}>{children}</DropdownMenuItem>
);

interface BoardTreeProps { boards: readonly BoardChoice[]; current?: string; onBoard(id: string): void; Row?: ComponentType<RowProps> }

export function BoardTree({ boards, current, onBoard, Row = PageRow }: BoardTreeProps) {
  const projects = useMemo(() => byProject(boards), [boards]);
  // With a board chosen its project is open; else everything is, to choose from.
  const [turned, setTurned] = useState<ReadonlySet<string>>(new Set());
  const isOpen = (project: Project) => (current === undefined || project.boards.some((board) => board.id === current)) !== turned.has(project.id);
  const turn = (id: string) => setTurned((now) => { const next = new Set(now); if (!next.delete(id)) next.add(id); return next; });
  return projects.map((project) => {
    const open = isOpen(project);
    return (
      <div key={project.id} className="comp-task-widget__project" role="group" aria-label={project.name}>
        <Row className="comp-task-widget__branch" expanded={open} stays onPress={() => turn(project.id)} rp={{ "data-rp-id": project.id, "data-rp-type": "project", "data-rp-label": project.name }}>
          <ChevronRight size={14} aria-hidden className={open ? "comp-task-widget__chevron--open" : undefined} />
          <span className="comp-task-widget__cut">{project.name}</span><span className="comp-task-widget__count">{project.boards.length}</span>
        </Row>
        {open && project.boards.map((board) => (
          <Row key={board.id} className="comp-task-widget__leaf" current={board.id === current} onPress={() => onBoard(board.id)} rp={{ "data-rp-id": board.id, "data-rp-type": `resource:${BOARD_TYPE}`, "data-rp-label": board.name }}>
            <span className="comp-task-widget__cut">{board.name}</span>{board.id === current && <Check size={14} aria-hidden />}
          </Row>
        ))}
      </div>
    );
  });
}
