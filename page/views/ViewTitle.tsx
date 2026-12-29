// The open view in the bar: its name, its star and its menu.
import { Layers, MoreHorizontal, Star } from "lucide-react";
import type { ContextMenuItem, ContextMenuState } from "@rightplace/ui";
import type { View } from "./viewsApi";
import "./views.css";

export function ViewTitle({ view, readOnly, onStar, menu, onMenu }: { view: View; readOnly: boolean; onStar(): void; menu(): ContextMenuItem[]; onMenu(state: ContextMenuState): void }) {
  const star = view.starred ? "Remove from the sidebar" : "Put in the sidebar";
  return (
    <div className="comp-task-view-title" data-rp-id={view.id} data-rp-type="task.view" data-rp-label={view.name}>
      <Layers size={15} className={`comp-task-view-icon comp-task-view-icon--${view.color}`} aria-hidden />
      <span className="comp-task-view-title__name" title={view.description || view.name}>{view.name}</span>
      {!readOnly && <button type="button" className="comp-task-view-star" aria-pressed={view.starred} aria-label={star} title={star} onClick={onStar}><Star size={14} aria-hidden /></button>}
      <button type="button" className="comp-task-view-title__more" aria-label={`More about ${view.name}`} onClick={(event) => {
        const at = event.currentTarget.getBoundingClientRect();
        onMenu({ x: at.left, y: at.bottom, items: menu() });
      }}><MoreHorizontal size={15} aria-hidden /></button>
    </div>
  );
}
