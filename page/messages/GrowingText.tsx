// A text field as high as its text, up to MAX_ROWS. Only a longer text scrolls: before that a scrollbar would stand in a
// field that shows everything (owner, 2026-12-23).
import { useState, type Ref } from "react";
import TextareaAutosize, { type TextareaAutosizeProps } from "react-textarea-autosize";

const MAX_ROWS = 24;

/** `closed`: one line, whatever its placeholder says. */
export function GrowingText({ closed, minRows, ...props }: Omit<TextareaAutosizeProps, "className" | "maxRows" | "onHeightChange"> & { closed?: boolean; ref?: Ref<HTMLTextAreaElement> }) {
  const [full, setFull] = useState(false);
  return (
    <TextareaAutosize {...props} minRows={closed ? 1 : minRows} className={`comp-task-messages__write${full ? " comp-task-messages__write--full" : ""}`} maxRows={closed ? 1 : MAX_ROWS}
      onHeightChange={(height, { rowHeight }) => setFull(height >= MAX_ROWS * rowHeight)}
      autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} />
  );
}
