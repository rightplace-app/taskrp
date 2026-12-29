// The Views page: the board's saved views, whose they are and how many tickets each has now (docs/views-design.md).
import { useState } from "react";
import { Layers, MoreHorizontal, Plus, Star } from "lucide-react";
import { Button, SegmentedToggle, type ContextMenuItem, type ContextMenuState } from "@rightplace/ui";
import { ActorAvatar, personName, usePeople } from "../lib/people";
import { useContextRecipes } from "../compat/copyContext";
import { viewRow } from "./viewRows";
import type { View } from "./viewsApi";
import "./views.css";

export interface ViewsPageProps {
  views: View[];
  loaded: boolean;
  /** By view; none while it is not counted yet. */
  counts: ReadonlyMap<string, number>;
  onOpen(id: string): void;
  onStar(view: View): void;
  /** Absent where the board cannot be changed. */
  onNew?(): void;
  menu(row: string): ContextMenuItem[];
  onContextMenu(state: ContextMenuState): void;
}

type Whose = "all" | "mine" | "board";

export function ViewsPage({ views, loaded, counts, onOpen, onStar, onNew, menu, onContextMenu }: ViewsPageProps) {
  const [whose, setWhose] = useState<Whose>("all");
  const all = usePeople();
  const recipe = useContextRecipes();
  const lists: Record<Whose, View[]> = { all: views, mine: views.filter((view) => view.mine), board: views.filter((view) => view.who === "board") };
  const shown = lists[whose];
  const openMenu = (view: View, x: number, y: number) => { const items = menu(viewRow(view.id)); if (items.length) onContextMenu({ x, y, items }); };
  return (
    <div className="comp-task-views" data-rp-type="task.views">
      <div className="comp-task-views__toolbar" style={{ height: "var(--toolbar-height)" }}>
        <SegmentedToggle<Whose> value={whose} onChange={setWhose} aria-label="Whose" options={[
          { value: "all", label: `All (${lists.all.length})` }, { value: "mine", label: `Mine (${lists.mine.length})` }, { value: "board", label: `Everyone's (${lists.board.length})` },
        ]} />
        {onNew && <Button type="button" variant="outline" className="comp-task-views__new" onClick={onNew}><Plus />New view</Button>}
      </div>
      <div className="comp-task-views__scroll" data-scroll-key="views">
        {shown.length > 0 ? (
          <table className="comp-task-views__table">
            <thead><tr><th>Name</th><th className="comp-task-views__who">Who sees it</th><th aria-label="Owner" /><th className="comp-task-views__count">Tickets</th><th aria-label="Star" /><th aria-label="More" /></tr></thead>
            <tbody>
              {shown.map((view) => (
                <tr key={view.id} className="comp-task-views__row" data-rp-id={view.id} data-rp-type="task.view" data-rp-label={view.name} data-rp-context={recipe.view({ id: view.id, title: view.name })}
                  onClick={() => onOpen(view.id)} onContextMenu={(event) => { event.preventDefault(); openMenu(view, event.clientX, event.clientY); }}>
                  <td className="comp-task-views__name">
                    <Layers size={15} className={`comp-task-view-icon comp-task-view-icon--${view.color}`} aria-hidden />
                    <button type="button" className="comp-task-views__open" onClick={(event) => { event.stopPropagation(); onOpen(view.id); }}>{view.name}</button>
                    {view.description && <span className="comp-task-views__description">{view.description}</span>}
                  </td>
                  <td className="comp-task-views__who">{view.who === "board" ? "Everyone" : "Only me"}</td>
                  <td><ActorAvatar className="comp-task-views__owner" size={18} title={personName(all, { kind: "user", ...view.owner })} actor={{ kind: "user", ...view.owner }} /></td>
                  <td className="comp-task-views__count">{counts.get(view.id) ?? "…"}</td>
                  <td><button type="button" className="comp-task-view-star" aria-pressed={view.starred} aria-label={view.starred ? "Remove from the sidebar" : "Put in the sidebar"} title={view.starred ? "Remove from the sidebar" : "Put in the sidebar"}
                    onClick={(event) => { event.stopPropagation(); onStar(view); }}><Star size={15} aria-hidden /></button></td>
                  <td><button type="button" className="comp-task-views__more" aria-label={`More about ${view.name}`} onClick={(event) => { event.stopPropagation(); const at = event.currentTarget.getBoundingClientRect(); openMenu(view, at.left, at.bottom); }}><MoreHorizontal size={15} aria-hidden /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : loaded ? (
          <div className="comp-task-views__empty">
            <Layers size={22} aria-hidden />
            <p>{whose === "all" ? "No views yet" : whose === "mine" ? "You have no views yet" : "Nobody has made a view for everyone yet"}</p>
            <p className="comp-task-views__hint">Filter the tickets and save it as a view, with its own layout and order.</p>
          </div>
        ) : <div className="comp-task-views__loading" aria-busy="true">{[0, 1, 2, 3].map((n) => <span key={n} className="comp-task-skeleton__bar" />)}</div>}
      </div>
    </div>
  );
}
