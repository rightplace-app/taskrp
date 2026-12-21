// A list row's grip and a board card have the page's own drag (reorder, change status) and also
// carry `data-rp-context`, so RightPlace can drop them on Agent Chat. Where the pointer is decides:
// inside the page the page's drag drops; outside it nothing here is a target, and the item is
// only handed over as a context. Without this, `closestCenter` would reorder on such a drop.
import type { CollisionDetection } from "@dnd-kit/core";

export function insidePage(detect: CollisionDetection): CollisionDetection {
  return (args) => {
    const at = args.pointerCoordinates;
    const outside = !!at && (at.x < 0 || at.y < 0 || at.x >= window.innerWidth || at.y >= window.innerHeight);
    return outside ? [] : detect(args);
  };
}
