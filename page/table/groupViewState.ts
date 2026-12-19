// Each task group keeps its own view state: the view (Table, List, Board), the selected and open task,
// and the scroll place of every view. All of it is Applet UI state (the host's view-state store), keyed by board and group.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { getAppletUiState, setAppletUiState, type AppletCtx } from "@rightplace/applet-sdk/v2";

/** A board's key for one group: `<base>:group:<group id>`. */
export const groupScopedKey = (base: string, group: string) => `${base}:group:${group}`;

export interface ScrollSpot { top: number; left: number }
/** Scroll places of one view, by the element's `data-scroll-key` ("table" for the Table's own scroller). */
export type ScrollPlaces = Record<string, ScrollSpot>;

/** The Table scroller, owned by SmartTable: it restores itself from initialScrollTop/Left. */
export const TABLE_SCROLL_KEY = "table";
const SAVE_DELAY_MS = 300;
/** How far down a view must be before "Back to top" shows. */
export const BACK_TO_TOP_AFTER_PX = 240;

/**
 * The scroll places of one group's view, read before the view mounts and saved as the user scrolls.
 * `ready` is false until the stored places are read: render the view only then, so it opens where it was.
 */
export function useViewScroll(ctx: AppletCtx, key: string, rootRef: RefObject<HTMLElement | null>) {
  const [loaded, setLoaded] = useState<{ key: string; places: ScrollPlaces } | null>(null);
  const placesRef = useRef<ScrollPlaces>({});
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingKey = useRef<string | null>(null);
  const [scrolledDown, setScrolledDown] = useState(false);
  const lastScroller = useRef<HTMLElement | null>(null);

  const flush = useCallback(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    const target = pendingKey.current;
    pendingKey.current = null;
    if (target) void setAppletUiState<ScrollPlaces>(ctx, target, { ...placesRef.current });
  }, [ctx]);

  useEffect(() => {
    let live = true;
    setScrolledDown(false);
    lastScroller.current = null;
    void getAppletUiState<ScrollPlaces | null>(ctx, key, null)
      .catch(() => null)
      .then((places) => {
        if (!live) return;
        placesRef.current = places ?? {};
        setLoaded({ key, places: placesRef.current });
      });
    return () => { live = false; flush(); };
  }, [ctx, key, flush]);

  const ready = loaded?.key === key;

  const remember = useCallback((scrollKey: string, top: number, left: number) => {
    placesRef.current = { ...placesRef.current, [scrollKey]: { top, left } };
    pendingKey.current = key;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(flush, SAVE_DELAY_MS);
  }, [key, flush]);

  // Restore the elements marked with data-scroll-key (List, Board) once the view has rendered.
  // The Table restores itself from tableScroll.
  useLayoutEffect(() => {
    if (!ready) return;
    const root = rootRef.current;
    if (!root) return;
    const restored = new Set<string>();
    let userScrolled = false;
    const apply = () => {
      if (userScrolled) return;
      for (const element of Array.from(root.querySelectorAll<HTMLElement>("[data-scroll-key]"))) {
        const scrollKey = element.dataset.scrollKey!;
        const spot = placesRef.current[scrollKey];
        if (!spot || restored.has(scrollKey)) continue;
        element.scrollTop = spot.top;
        element.scrollLeft = spot.left;
        // Content that is not laid out yet clamps the place: try again on the next frame.
        if (Math.abs(element.scrollTop - spot.top) <= 1 && Math.abs(element.scrollLeft - spot.left) <= 1) restored.add(scrollKey);
      }
    };
    apply();
    const frames: number[] = [];
    let count = 0;
    const tick = () => { apply(); if (++count < 10) frames.push(requestAnimationFrame(tick)); };
    frames.push(requestAnimationFrame(tick));
    const stop = () => { userScrolled = true; };
    root.addEventListener("wheel", stop, { passive: true, capture: true });
    root.addEventListener("pointerdown", stop, { capture: true });
    root.addEventListener("keydown", stop, { capture: true });
    return () => {
      frames.forEach(cancelAnimationFrame);
      root.removeEventListener("wheel", stop, { capture: true });
      root.removeEventListener("pointerdown", stop, { capture: true });
      root.removeEventListener("keydown", stop, { capture: true });
    };
  }, [ready, key, rootRef]);

  // Scroll events do not bubble: listen in the capture phase for every scroller of the view.
  useEffect(() => {
    const root = rootRef.current;
    if (!root || !ready) return;
    const onScroll = (event: Event) => {
      const element = event.target as HTMLElement | null;
      if (!element || !(element instanceof HTMLElement)) return;
      const scrollKey = element.dataset.scrollKey;
      const isTable = element.classList.contains("comp-smart-table__scroll");
      if (!scrollKey && !isTable) return;
      lastScroller.current = element;
      setScrolledDown(element.scrollTop > BACK_TO_TOP_AFTER_PX);
      if (scrollKey) remember(scrollKey, element.scrollTop, element.scrollLeft);
    };
    root.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => root.removeEventListener("scroll", onScroll, { capture: true });
  }, [ready, rootRef, remember]);

  const tableSpot = ready ? loaded!.places[TABLE_SCROLL_KEY] : undefined;
  const onTableScroll = useCallback((top: number, left: number) => remember(TABLE_SCROLL_KEY, top, left), [remember]);
  const backToTop = useCallback(() => {
    lastScroller.current?.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  return { ready, tableSpot, onTableScroll, scrolledDown, backToTop };
}
