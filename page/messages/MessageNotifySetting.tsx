// Which messages of the board RightPlace tells the person of (docs/messages-design.md section 14).
import { useEffect, useState } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@rightplace/ui";
import { readNotify, refusal, saveNotify, type Notify } from "./messagesApi";

const CHOICES: { value: Notify; label: string }[] = [
  { value: "all", label: "New messages" },
  { value: "important", label: "Important messages only" },
  { value: "none", label: "Off" },
];

export function MessageNotifySetting({ ctx, readOnly }: { ctx: unknown; readOnly: boolean }) {
  const [notify, setNotify] = useState<Notify | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    readNotify(ctx).then((now) => { if (live) setNotify(now); }, () => { if (live) setError("The setting could not be read."); });
    return () => { live = false; };
  }, [ctx]);
  const choose = (next: Notify) => {
    const before = notify;
    setNotify(next);
    setError(null);
    saveNotify(ctx, next).catch((cause) => { setNotify(before); setError(refusal(cause, "The setting could not be saved.")); });
  };
  return (
    <div className="comp-stage-settings__field">
      <label className="comp-stage-settings__label">Notify me of</label>
      <Select value={notify ?? ""} disabled={readOnly || notify === null} onValueChange={(value) => choose(value as Notify)}>
        <SelectTrigger className="comp-stage-settings__select w-60" aria-label="Notify me of"><SelectValue /></SelectTrigger>
        <SelectContent>{CHOICES.map(({ value, label }) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent>
      </Select>
      <p className="comp-task-notify-setting__hint comp-stage-settings__label">Only what arrives in the inbox: a message that a filter takes out of it shows as unread at its folder. Decisions and texts that name you always notify. For you only, on all your computers.</p>
      {error && <p className="comp-stage-settings__error" role="alert">{error}</p>}
    </div>
  );
}
