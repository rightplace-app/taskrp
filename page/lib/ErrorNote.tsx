// Something could not be done: one plain sentence, and what the computer said behind "Details".
export function ErrorNote({ text, error, className = "" }: { text: string; error: unknown; className?: string }) {
  const said = error instanceof Error ? error.message : typeof error === "string" ? error : JSON.stringify(error) ?? "";
  return (
    <div className={`comp-task-error-note ${className}`} role="alert">
      {text}
      {said && (
        <details className="comp-task-error-note__details mt-1">
          <summary className="comp-task-error-note__summary w-fit cursor-pointer text-muted-foreground">Details</summary>
          <p className="comp-task-error-note__said mt-1 select-text whitespace-pre-wrap break-words text-muted-foreground">{said}</p>
        </details>
      )}
    </div>
  );
}
