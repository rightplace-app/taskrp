// Task search: a floating field over the top of the task views. The toolbar's Search button or
// Cmd/Ctrl+F opens it; Cmd/Ctrl+F again, Escape or its close button closes it and clears the search.
import { useCallback, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { Button, SearchInput } from "@rightplace/ui";
import "./task-search.css";

/** The search field's open state; it starts open when a stored search is active. */
export function useTaskSearch(query: string, setQuery: (query: string) => void) {
  const [open, setOpenRaw] = useState(query !== "");
  // A search restored after the page opened shows its field too.
  useEffect(() => { if (query !== "") setOpenRaw(true); }, [query]);
  const [focusRequest, setFocusRequest] = useState(0);
  const show = useCallback(() => { setOpenRaw(true); setFocusRequest((n) => n + 1); }, []);
  const close = useCallback(() => { setOpenRaw(false); setQuery(""); }, [setQuery]);
  const toggle = useCallback(() => { if (open) close(); else show(); }, [open, close, show]);

  // Cmd/Ctrl+F toggles the search from anywhere on the board (a List title field included),
  // except inside the task detail, whose editor has its own find.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey || event.shiftKey || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "f") return;
      if (event.target instanceof Element && event.target.closest(".comp-task-detail-editor")) return;
      event.preventDefault();
      event.stopPropagation();
      toggle();
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [toggle]);

  return { open, show, close, toggle, focusRequest };
}

export function TaskSearchBar({ query, onQueryChange, onClose, focusRequest }: {
  query: string;
  onQueryChange: (query: string) => void;
  onClose: () => void;
  /** Changes each time the field should take the focus. */
  focusRequest: number;
}) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, [focusRequest]);
  return (
    <div className="comp-task-search" role="search">
      <SearchInput
        ref={input}
        containerClassName="comp-task-search__field"
        className="comp-task-search__input"
        placeholder="Search tasks"
        aria-label="Search tasks"
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") { event.preventDefault(); onClose(); }
          // Keys typed here stay here: the List's title fields and the table do not see them.
          event.stopPropagation();
        }}
        onClear={() => onQueryChange("")}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
      />
      <Button type="button" variant="ghost" size="icon" className="comp-task-search__close" aria-label="Close search" title="Close search (Esc)" onClick={onClose}>
        <X />
      </Button>
    </div>
  );
}
