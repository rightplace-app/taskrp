// Which messages of the board RightPlace tells the person of (docs/messages-design.md section 14).
import { useState } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@rightplace/ui";
import { useBoardValue } from "../lib/boardChanges";
import { readNotify, refusal, saveNotify, type Notify } from "./messagesApi";

const CHOICES: { value: Notify; label: string }[] = [
  { value: "all", label: "New messages" },
  { value: "important", label: "Important messages only" },
  { value: "none", label: "Off" },
];

export function MessageNotifySetting({ ctx, resourceId, readOnly }: { ctx: unknown; resourceId: string | null | undefined; readOnly: boolean }) {
  const [error, setError] = useState<string | null>(null);
  // Read again when the board changes: it may have been chosen on another computer.
  const [stored, reload] = useBoardValue<Notify | null>(ctx, resourceId, null, () => readNotify(ctx));
  /** Being stored; one at a time, so that what shows is what the board has. */
  const [saving, setSaving] = useState<Notify | null>(null);
  const choose = async (next: Notify) => {
    setSaving(next);
    setError(null);
    try { await saveNotify(ctx, next); } catch (cause) { setError(refusal(cause, "The setting could not be saved.")); }
    await reload();
    setSaving(null);
  };
  return (
    <div className="comp-stage-settings__field">
      <label className="comp-stage-settings__label">Notify me of</label>
      <Select value={saving ?? stored ?? ""} disabled={readOnly || stored === null || saving !== null} onValueChange={(value) => void choose(value as Notify)}>
        <SelectTrigger className="comp-stage-settings__select w-60" aria-label="Notify me of"><SelectValue /></SelectTrigger>
        <SelectContent>{CHOICES.map(({ value, label }) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent>
      </Select>
      <p className="comp-task-notify-setting__hint comp-stage-settings__label">Only what arrives in the inbox: a message that a filter takes out of it shows as unread at its folder. Decisions and texts that name you always notify. For you only, on all your computers.</p>
      {error && <p className="comp-stage-settings__error" role="alert">{error}</p>}
    </div>
  );
}
