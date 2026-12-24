import { useEffect, useRef, type DependencyList } from "react";

/** An effect for what changed. A view that is shown again (`KeptViews`, or RightPlace's own tabs) runs its effects again with
 *  the same values: `again` runs then, so that it does not start over with an empty page. */
export function useChangeEffect(changed: () => void, again: () => void, deps: DependencyList): void {
  const before = useRef<DependencyList | null>(null);
  useEffect(() => {
    const same = before.current?.every((value, i) => Object.is(value, deps[i])) ?? false;
    before.current = deps;
    if (same) again(); else changed();
  }, deps);
}
