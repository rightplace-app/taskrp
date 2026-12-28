// A menu in a column 180 to 450 px wide: a flyout beside it would stand outside. What opens a list goes on to it in the same
// place, with the way back above it, as on a phone.
import type { ComponentType } from "react";
import { Check, ChevronLeft } from "lucide-react";
import type { ContextMenuItem, ContextMenuState } from "@rightplace/ui";

const separator: ContextMenuItem = { label: "", separator: true, onAction: () => {} };

/** A label's colour, in the place of an icon. */
const dotOf = (color: string) => (({ className }: { className?: string }) => <span aria-hidden className={className} style={{ borderRadius: "50%", background: color, transform: "scale(.8)" }} />) as ComponentType<{ className?: string }> as ContextMenuItem["icon"];

/** `show` is called again after the menu has closed for the press. */
export function drillMenu(menu: ContextMenuState, show: (menu: ContextMenuState) => void): ContextMenuState {
  const go = (items: ContextMenuItem[]) => setTimeout(() => show({ ...menu, items }), 0);
  const items: ContextMenuItem[] = menu.items.map((item) => {
    if (!item.children?.length) return item;
    const { children, ...rest } = item;
    const list = children.map((child): ContextMenuItem => {
      if (child.separator) return child;
      const { checked, color, ...own } = child;
      return checked ? { ...own, icon: Check, iconClassName: undefined } : color && !own.icon ? { ...own, icon: dotOf(color) } : own;
    });
    return { ...rest, label: `${item.label}…`, onAction: () => void go([{ label: item.label, icon: ChevronLeft, onAction: () => void go(items) }, separator, ...list]) };
  });
  return { ...menu, items };
}

/** The menu's own guess of its height: 28 px a line, 9 a separator. A longer one than the page is put at the top, and scrolls. */
export const isLong = ({ items }: ContextMenuState) => items.reduce((sum, item) => sum + (item.separator ? 9 : 28), 8) > window.innerHeight - 16;

/** RightPlace closes a menu when anything scrolls, the menu itself too (until its Core UI knows better). Answers the end of it. */
export function letMenusScroll(): () => void {
  const own = (event: Event) => { if (event.target instanceof Element && event.target.closest(".comp-context-menu")) event.stopImmediatePropagation(); };
  window.addEventListener("scroll", own, true);
  return () => window.removeEventListener("scroll", own, true);
}
